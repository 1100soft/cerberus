"""Capture the actual Automation pane with read-only copies of a workflow export.

Run with the project dev server on port 3000 and GTK/WebKitGTK available.
"""
import argparse
import json
from pathlib import Path

import gi

gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import GLib, Gtk, WebKit2

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('data_dir', type=Path)
parser.add_argument('output_dir', type=Path)
parser.add_argument('view', choices=['release', 'architecture', 'review', 'mail', 'mail-evidence'])
args = parser.parse_args()
project_name, selection, titles = {
    'release': ('Mountlet', 'Publish', {'Integrate', 'Publish', 'Release publish'}),
    'architecture': ('Mountlet', 'Architect', {'Review', 'Architect', 'Architect review', 'Architect repair'}),
    'review': ('Mountlet', 'Review', {'Review', 'Architect', 'Architect review', 'Architect repair',
                                   'CI fix', 'Integrate', 'Publish', 'Release', 'Release publish', 'Revise'}),
    'mail': ('1100', 'Email triage', {'Email triage', 'Email injection guard', 'Email expense', 'Email support', 'Email feedback'}),
    'mail-evidence': ('1100', 'Email triage', {'Email triage', 'Email injection guard', 'Email expense', 'Email support', 'Email feedback'}),
}[args.view]

workspace = args.data_dir / 'automation-config'
projects = json.loads((workspace / 'catalog.json').read_text())['projects']
project = next(item for item in projects if item['name'] == project_name)
jobs = [item for item in json.loads((workspace / 'current.json').read_text())['automations'] if item['title'] in titles]
mailbox = json.loads((args.data_dir / 'feedback-mailboxes' / (project['id'] + '.json')).read_text())
folder_scope = '\0mailbox'
folders = {'INBOX'}
for job in jobs:
    job['prompt'] = 'Review fixture'
    if args.view.startswith('mail') and job['title'] == 'Email triage':
        job['declaredOutputs'] = [
            {'kind': 'mail-move', 'destination': [folder_scope, *parts]}
            for parts in [('Folders', 'Reports'), ('Folders', 'Support'), ('INBOX',)]
        ]
        folders.update(['Folders', 'Folders/Reports', 'Folders/Support'])
    if job.get('emailRecipient'):
        job['emailRecipient'] = 'expense@example.test'

fixture = {
    'project': {'id': project['id'], 'displayName': project_name, 'localPath': '/fixture'},
    'jobs': jobs,
    'selection': next(job['id'] for job in jobs if job['title'] == selection),
    'mailbox': {key: mailbox.get(key) for key in ('enabled', 'inbox', 'drafts', 'sent', 'notes', 'metadata')},
    'folders': [{'path': name, 'delimiter': '/', 'selectable': name != 'Folders'} for name in sorted(folders)],
    'showEvidence': args.view == 'mail-evidence',
}

script = r"""
(async()=>{
  const fixture = __FIXTURE__;
  const refresh=(await import('/@react-refresh')).default;
  refresh.injectIntoGlobalHook(window);
  window.$RefreshReg$=()=>{};
  window.$RefreshSig$=()=>type=>type;
  window.__vite_plugin_react_preamble_installed__=true;
  const pause = (ms=40) => new Promise(resolve=>setTimeout(resolve,ms));
  const source = await(await fetch('/src/components/SavedPromptsPanel.tsx')).text();
  const moduleUrl = name => source.match(new RegExp('from "([^"]*/'+name+'\\.ts[^"]*)"'))[1];
  const saved = await import(moduleUrl('savedPrompts'));
  const scheduler = await(await fetch(moduleUrl('savedPrompts'))).text();
  const {feedback} = await import(scheduler.match(/from "([^"]*\/feedback\.ts[^"]*)"/)[1]);
  feedback.config=async()=>fixture.mailbox;
  feedback.setup=async()=>fixture.folders;
  const config = await import('/src/lib/automationConfig.ts');
  saved.replaceAutomationConfiguration(fixture.jobs.map(job=>({...job,
    trigger:job.conditionSets?.[0][0]||job.conditions[0],repositoryId:job.repositoryIds?.[0]||'',
    target:'new',threadId:'',minutes:job.minutes||60,nextAt:Date.now()+3600000,editor:'vscode',
  })),config.automationConfigurationRevision(saved.savedPrompts()));
  document.documentElement.style.setProperty('--ui-zoom','1');
  const React=(await import('/node_modules/.vite/deps/react.js')).default;
  const h=React.createElement;
  const dom=await import('/node_modules/.vite/deps/react-dom_client.js');
  const createRoot=dom.createRoot||dom.default.createRoot;
  const {SavedPromptsPanel}=await import('/src/components/SavedPromptsPanel.tsx');
  const {useAutomationGraphPreload}=await import('/src/lib/useAutomationGraph.ts');
  const graphRepositories=[fixture.project];
  const graphAccounts=[[],{repositories:{},defaultAccount:null},{identities:[],settings:{defaultAccounts:{},repositories:{}}},[]];
  const {useZoomTooltips}=await import('/src/components/ZoomTooltips.tsx');
  const mount=document.createElement('div');
  document.body.replaceChildren(mount);
  const root=createRoot(mount);
  function Workspace(){
    useZoomTooltips();
    const [selectedAutomation,setSelectedAutomation]=React.useState(fixture.selection);
    const graphCache=useAutomationGraphPreload(graphRepositories,graphAccounts,false,fixture.project.id);
    return h('div',{className:'shell'},h('main',null,h('section',{className:'automation-page'},
      h(SavedPromptsPanel,{graphCache,selectedAutomation,setSelectedAutomation,initialRepositoryId:fixture.project.id,onProjectChange:()=>{},repositories:graphRepositories,
        profiles:[],chatgptSettings:{repositories:{},defaultAccount:null},
        external:{identities:[],settings:{defaultAccounts:{},repositories:{}}},identities:[]}))));
  }
  root.render(h(Workspace));
  for(let i=0;i<100&&!mount.querySelector('[data-graph-edge]');i++)await pause();
  if(!mount.querySelector('[data-graph-edge]'))throw Error('Expected graph connections');
  if(getComputedStyle(mount.querySelector('.automation-panes')).display!=='grid')throw Error('Automation stylesheet did not load');
  if(fixture.showEvidence){
    const findRoute=()=>[...mount.querySelectorAll('[data-graph-edge]')].find(item=>item.getAttribute('aria-description')?.includes('takes precedence'));
    for(let i=0;i<100&&!findRoute();i++)await pause();
    const route=findRoute();
    const track=[...mount.querySelectorAll('[data-graph-track]')].find(item=>
      JSON.parse(item.dataset.trackRoutes).includes(route?.dataset.graphEdge));
    if(track){
      const point=track.getPointAtLength(track.getTotalLength()/2).matrixTransform(track.getScreenCTM());
      track.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:point.x,clientY:point.y}));
    }
  }
  await pause(250);
  window.__captureReady='ready';
})().catch(error=>{window.__captureReady=String(error);});
""".replace('__FIXTURE__', json.dumps(fixture))

window = Gtk.OffscreenWindow()
view = WebKit2.WebView(web_context=WebKit2.WebContext.new_ephemeral())
view.set_size_request(2200 if args.view in ('architecture', 'review') else 1680, 1080)
window.add(view)
window.show_all()
result = 1
started = False
capturing = False


def captured(webview, task):
    global result
    surface = webview.get_snapshot_finish(task)
    args.output_dir.mkdir(parents=True, exist_ok=True)
    output = args.output_dir / f'automation-{args.view}.png'
    surface.write_to_png(str(output))
    print(output)
    result = 0
    Gtk.main_quit()


def checked(webview, task):
    global capturing
    value = webview.evaluate_javascript_finish(task).to_string()
    if value in ('undefined', 'null'):
        return
    capturing = True
    if value == 'ready':
        webview.get_snapshot(WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE, None, captured)
    else:
        print(value)
        Gtk.main_quit()


def poll():
    if capturing:
        return False
    view.evaluate_javascript('window.__captureReady', -1, None, None, None, checked)
    return True


def loaded(webview, event):
    global started
    if event == WebKit2.LoadEvent.FINISHED and not started:
        started = True
        webview.evaluate_javascript(script + '\nvoid 0;', -1, None, None, None, None)
        GLib.timeout_add(300, poll)


view.connect('load-changed', loaded)
styles = Path(__file__).resolve().parents[1] / 'src'
css = (styles / 'palette.css').read_text() + '\n' + '\n'.join(
    line for line in (styles / 'styles.css').read_text().splitlines() if not line.startswith('@import')
)
view.load_html(f'<!doctype html><html><head><style>{css}</style></head><body></body></html>', 'http://127.0.0.1:3000/')
GLib.timeout_add_seconds(20, lambda: (Gtk.main_quit(), False)[1])
Gtk.main()
raise SystemExit(result)
