use std::path::PathBuf;

#[tauri::command]
pub async fn select_link_repository_folder(
    window: tauri::WebviewWindow,
    title: String,
    default_path: Option<PathBuf>,
) -> Result<Option<PathBuf>, String> {
    let title = format!("GitCerberus — {title}");
    let (send, receive) = tokio::sync::oneshot::channel();
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;
        use std::{cell::RefCell, rc::Rc};

        let owner = window.clone();
        window
            .run_on_main_thread(move || {
                let parent = match owner.gtk_window() {
                    Ok(parent) => parent,
                    Err(error) => {
                        let _ = send.send(Err(error.to_string()));
                        return;
                    }
                };
                let chooser = linux_chooser(parent.upcast_ref(), &title, default_path);
                let send = Rc::new(RefCell::new(Some(send)));
                let destroyed = Rc::clone(&send);
                chooser.connect_destroy(move |_| {
                    if let Some(send) = destroyed.borrow_mut().take() {
                        let _ = send.send(Ok(None));
                    }
                });
                chooser.connect_response(move |chooser, response| {
                    let selected = (response == gtk::ResponseType::Accept)
                        .then(|| chooser.filename())
                        .flatten();
                    if let Some(send) = send.borrow_mut().take() {
                        let _ = send.send(Ok(selected));
                    }
                    // The response completes the dialog. Do not reenter it via a delete event.
                    unsafe { chooser.destroy() };
                });
                chooser.show();
            })
            .map_err(|error| error.to_string())?;
    }
    #[cfg(not(target_os = "linux"))]
    {
        use tauri_plugin_dialog::DialogExt;
        let mut chooser = window.dialog().file().set_parent(&window).set_title(title);
        if let Some(path) = default_path {
            chooser = chooser.set_directory(path);
        }
        chooser.pick_folder(move |selected| {
            let result = selected.map(|path| path.into_path()).transpose();
            let _ = send.send(result.map_err(|error| error.to_string()));
        });
    }
    receive.await.map_err(|error| error.to_string())?
}

#[cfg(target_os = "linux")]
fn linux_chooser(
    parent: &gtk::Window,
    title: &str,
    default_path: Option<PathBuf>,
) -> gtk::FileChooserDialog {
    use gtk::prelude::*;

    let chooser = gtk::FileChooserDialog::with_buttons(
        Some(title),
        Some(parent),
        gtk::FileChooserAction::SelectFolder,
        &[
            ("Cancel", gtk::ResponseType::Cancel),
            ("Select Folder", gtk::ResponseType::Accept),
        ],
    );
    chooser.set_application(parent.application().as_ref());
    chooser.set_role("gitcerberus-link-repository-folder");
    chooser.set_modal(true);
    chooser.set_destroy_with_parent(true);
    chooser.set_show_hidden(true);
    chooser.set_local_only(true);
    add_folder_controls(&chooser);
    if let Some(path) = default_path {
        chooser.set_current_folder(path);
    }
    chooser
}

#[cfg(target_os = "linux")]
fn add_folder_controls(chooser: &gtk::FileChooserDialog) {
    use gtk::{gio, glib, prelude::*};
    use std::{cell::RefCell, path::Path, rc::Rc};

    let controls = gtk::Box::new(gtk::Orientation::Vertical, 4);
    let row = gtk::Box::new(gtk::Orientation::Horizontal, 8);
    let path_label = gtk::Label::with_mnemonic("_Path");
    let entry = gtk::Entry::new();
    entry.set_activates_default(false);
    path_label.set_mnemonic_widget(Some(&entry));
    let go = gtk::Button::with_label("Go");
    let hidden = gtk::CheckButton::with_label("Show hidden folders");
    chooser
        .bind_property("show-hidden", &hidden, "active")
        .bidirectional()
        .sync_create()
        .build();
    row.pack_start(&path_label, false, false, 0);
    row.pack_start(&entry, true, true, 0);
    row.pack_start(&go, false, false, 0);
    row.pack_start(&hidden, false, false, 0);
    controls.pack_start(&row, false, false, 0);
    let error = gtk::Label::new(None);
    error.set_xalign(0.0);
    controls.pack_start(&error, false, false, 0);
    controls.show_all();
    error.hide();
    chooser.set_extra_widget(&controls);

    let pending = Rc::new(RefCell::new(None::<gio::Cancellable>));
    let cancel = {
        let pending = Rc::clone(&pending);
        move || {
            if let Some(request) = pending.borrow_mut().take() {
                request.cancel();
            }
        }
    };
    let update_entry = {
        let entry = entry.clone();
        let cancel = cancel.clone();
        move |chooser: &gtk::FileChooserDialog| {
            cancel();
            if let Some(folder) = chooser.current_folder() {
                entry.set_text(&folder.to_string_lossy());
            }
        }
    };
    update_entry(chooser);
    chooser.connect_current_folder_changed(update_entry);
    chooser.connect_destroy({
        let cancel = cancel.clone();
        move |_| cancel()
    });
    entry.connect_changed({
        let error = error.clone();
        let cancel = cancel.clone();
        move |_| {
            cancel();
            error.hide();
        }
    });
    let weak_chooser = chooser.downgrade();
    entry.connect_activate(move |entry| {
        cancel();
        error.hide();
        let text = entry.text();
        if text.is_empty() {
            return;
        }
        let Some(chooser) = weak_chooser.upgrade() else {
            return;
        };
        let path = Path::new(text.as_str());
        let destination = if let Ok(relative) = path.strip_prefix("~") {
            glib::home_dir().join(relative)
        } else if path.is_absolute() {
            path.to_owned()
        } else if let Some(current) = chooser.current_folder() {
            current.join(path)
        } else {
            error.set_text("Enter an absolute folder path.");
            error.show();
            return;
        };

        let file = gio::File::for_path(destination);
        let request = gio::Cancellable::new();
        *pending.borrow_mut() = Some(request.clone());
        let weak_chooser = weak_chooser.clone();
        let weak_error = error.downgrade();
        let completion = request.clone();
        let destination = file.clone();
        file.query_info_async(
            "standard::type",
            gio::FileQueryInfoFlags::NONE,
            glib::Priority::DEFAULT,
            Some(&request),
            move |info| {
                if completion.is_cancelled() {
                    return;
                }
                let (Some(chooser), Some(error)) = (weak_chooser.upgrade(), weak_error.upgrade())
                else {
                    return;
                };
                match info {
                    Ok(info) if info.file_type() == gio::FileType::Directory => {
                        if chooser.set_current_folder_file(&destination).is_ok() {
                            return;
                        }
                        error.set_text("Could not open that folder.");
                    }
                    _ => error.set_text("Enter a path to an accessible folder."),
                }
                error.show();
            },
        );
    });
    let entry = entry.downgrade();
    go.connect_clicked(move |_| {
        if let Some(entry) = entry.upgrade() {
            entry.emit_activate();
        }
    });
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use gtk::prelude::*;

    #[test]
    #[ignore = "Requires a GTK display"]
    fn link_picker_shows_hidden_folders_and_has_a_native_parent() {
        gtk::init().unwrap();
        let app = gtk::Application::new(
            Some("dev.gitcerberus.app"),
            gtk::gio::ApplicationFlags::NON_UNIQUE,
        );
        app.register(None::<&gtk::gio::Cancellable>).unwrap();
        let parent: gtk::Window = gtk::ApplicationWindow::new(&app).upcast();
        let root = tempfile::tempdir().unwrap();
        let hidden = root.path().join(".checkout");
        std::fs::create_dir(&hidden).unwrap();
        let chooser = linux_chooser(
            &parent,
            "GitCerberus — Link checkout",
            Some(root.path().to_owned()),
        );
        assert!(chooser.shows_hidden());
        assert_eq!(chooser.transient_for(), Some(parent));
        assert_eq!(chooser.application(), Some(app));
        assert!(chooser.is_modal());
        assert_eq!(
            chooser.role().as_deref(),
            Some("gitcerberus-link-repository-folder")
        );
        let controls = chooser
            .extra_widget()
            .unwrap()
            .downcast::<gtk::Box>()
            .unwrap();
        let children = controls.children();
        let row = children[0].clone().downcast::<gtk::Box>().unwrap();
        let widgets = row.children();
        let entry = widgets[1].clone().downcast::<gtk::Entry>().unwrap();
        let hidden_toggle = widgets[3].clone().downcast::<gtk::CheckButton>().unwrap();
        assert!(hidden_toggle.is_active());
        hidden_toggle.set_active(false);
        assert!(!chooser.shows_hidden());
        chooser.set_show_hidden(true);
        assert!(hidden_toggle.is_active());

        chooser.show();
        let wait_for = |step: &str, ready: &dyn Fn() -> bool| {
            let context = gtk::glib::MainContext::default();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(3);
            while !ready() {
                assert!(
                    std::time::Instant::now() < deadline,
                    "GTK folder navigation timed out at {step}; entry={:?}, folder={:?}",
                    entry.text(),
                    chooser.current_folder()
                );
                while context.pending() {
                    context.iteration(false);
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
        };
        wait_for("initial or browsed path", &|| {
            entry.text().as_str() == root.path().to_str().unwrap()
        });
        entry.set_text(hidden.to_str().unwrap());
        entry.emit_activate();
        wait_for("typed hidden path", &|| {
            chooser.current_folder().as_ref() == Some(&hidden)
        });

        assert!(chooser.set_current_folder(root.path()));
        wait_for("initial or browsed path", &|| {
            entry.text().as_str() == root.path().to_str().unwrap()
        });
        entry.set_text("missing");
        entry.emit_activate();
        wait_for("invalid path error", &|| children[1].is_visible());
        assert_eq!(chooser.current_folder().as_deref(), Some(root.path()));
    }
}
