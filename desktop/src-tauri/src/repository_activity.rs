//! Explicit checkout changes conflict only with app work in the same project.
use std::{
    collections::HashMap,
    sync::{Condvar, Mutex, OnceLock},
};
#[derive(Default)]
struct Activity {
    jobs: usize,
    changing: bool,
}
fn state() -> &'static (Mutex<HashMap<String, Activity>>, Condvar) {
    static STATE: OnceLock<(Mutex<HashMap<String, Activity>>, Condvar)> = OnceLock::new();
    STATE.get_or_init(Default::default)
}
pub struct Guard {
    project: String,
    changing: bool,
}
fn enter(project: &str, changing: bool) -> Result<Guard, String> {
    let mut all = state().0.lock().map_err(|e| e.to_string())?;
    let current = all.entry(project.into()).or_default();
    if current.changing || changing && current.jobs > 0 {
        return Err(
            "This project has an active agent, script, or branch change. Wait for it to finish."
                .into(),
        );
    }
    if changing {
        current.changing = true;
    } else {
        current.jobs += 1;
    }
    Ok(Guard {
        project: project.into(),
        changing,
    })
}
pub fn job(project: &str) -> Result<Guard, String> {
    enter(project, false)
}
pub fn wait_job(project: &str) -> Result<Guard, String> {
    let (lock, changed) = state();
    let mut all = lock.lock().map_err(|e| e.to_string())?;
    while all.get(project).is_some_and(|entry| entry.changing) {
        all = changed.wait(all).map_err(|e| e.to_string())?;
    }
    all.entry(project.into()).or_default().jobs += 1;
    Ok(Guard {
        project: project.into(),
        changing: false,
    })
}
pub fn change(project: &str) -> Result<Guard, String> {
    enter(project, true)
}
impl Drop for Guard {
    fn drop(&mut self) {
        if let Ok(mut all) = state().0.lock() {
            if let Some(current) = all.get_mut(&self.project) {
                if self.changing {
                    current.changing = false;
                    state().1.notify_all();
                } else {
                    current.jobs = current.jobs.saturating_sub(1);
                }
                if !current.changing && current.jobs == 0 {
                    all.remove(&self.project);
                }
            }
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checkout_gate_is_project_scoped_and_releases_on_drop() {
        let _elsewhere = job("elsewhere").unwrap();
        let active = job("target").unwrap();
        assert!(change("target").is_err());
        drop(active);
        let checkout = change("target").unwrap();
        assert!(job("target").is_err());
        assert!(change("target").is_err());
        drop(checkout);
        assert!(job("target").is_ok());
    }

    #[test]
    fn waiting_job_yields_until_checkout_change_finishes() {
        let checkout = change("waiting-project").unwrap();
        let (sent, received) = std::sync::mpsc::channel();
        let task = std::thread::spawn(move || {
            let _job = wait_job("waiting-project").unwrap();
            sent.send(()).unwrap();
        });
        assert!(received
            .recv_timeout(std::time::Duration::from_millis(30))
            .is_err());
        assert!(job("independent-project").is_ok());
        drop(checkout);
        received
            .recv_timeout(std::time::Duration::from_secs(2))
            .unwrap();
        task.join().unwrap();
    }
}
