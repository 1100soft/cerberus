"""Regression check for viewport filling in Tauri's Linux WebKit engine.
Run with /usr/bin/python3 desktop/scripts/check-viewport.py (GTK/WebKitGTK required).
An offscreen window exercises the real stylesheet without opening a desktop window.
"""
import json
from pathlib import Path
import sys
import subprocess
import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2, GLib

if len(sys.argv) == 1:
    for width, height in [(900, 620), (1100, 700), (1720, 1080), (2200, 700)]:
        subprocess.run([sys.executable, __file__, str(width), str(height)], check=True)
    sys.exit(0)

css = (Path(__file__).resolve().parents[1] / "src/styles.css").read_text()
css = "\n".join(line for line in css.splitlines() if not line.startswith("@import"))
html = """<div class="shell"><aside><div class="brand">GitCerberus</div><nav>Repositories</nav></aside><main><div class="projects-page" style="display:contents">
<section class="toolbar">Repository controls</section><div class="summary">Repositories</div>
<div class="repository-workspace"><div class="repository-list-column"><div class="repo-list-controls">Filters and sort</div><section class="repo-grid">Repositories</section></div>
<section class="history-panel">Commit history</section></div>
<div class="pane-divider"></div><section class="codex-panel"><header>Conversations</header>
<div class="codex-body"><div class="provider-controls">Codex · Cursor</div><div class="codex-conversations"><div class="codex-thread-list"><button>Conversation with a long title that should wrap</button></div><div class="codex-messages"><article class="codex-message user"><div>A prompt with enough text to exercise wrapping within the available pane width.</div></article></div></div></div></section></div></main></div>"""
script = """JSON.stringify([false, true].flatMap(open => [0.75, 1, 1.4, 1.5].map(zoom => {
 document.querySelector('.shell').classList.toggle('sidebar-open', open);
 document.querySelector('aside').hidden = !open;
 document.documentElement.style.setProperty('--ui-zoom', zoom);
 const main = document.querySelector('main');
 const shell = document.querySelector('.shell').getBoundingClientRect();
 const ai = document.querySelector('.codex-panel').getBoundingClientRect();
 const panes = [...document.querySelectorAll('.repository-workspace, .repo-grid, .history-panel, .codex-panel, .codex-thread-list, .codex-messages')].map(node => { const r = node.getBoundingClientRect(); return {name: node.className, left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width, height:r.height, overflow:node.scrollWidth-node.clientWidth}; });
 return {open, zoom, width:innerWidth, panes, viewport: innerHeight, shell: shell.height,
   bottomGap: innerHeight - ai.bottom,
   expectedGap: parseFloat(getComputedStyle(main).paddingBottom) * zoom};
})))"""
# Also exercise page switches: page selectors must not alter the shared sidebar.
script = script.replace("JSON.stringify(", "const viewportChecks = ", 1).rstrip()[:-1] + ";" + """
const architectChecks = [];
const split = document.querySelector('.codex-conversations');
const normalReader=split.querySelector('.codex-messages');
normalReader.hidden=true;
split.insertAdjacentHTML('beforeend', `<section class="chat-message-column architect-reader"><div class="architect-reader-header"><strong>Architect</strong><button class="app-select" type="button">Work account · 26 Dec</button><label><input type="checkbox"> Automated turns</label><button class="architect-toggle" type="button">»</button></div>
  <div class="message-display"><div class="codex-messages"><p>Conversation history</p></div></div>
  <form class="chat-composer"><textarea aria-label="Message"></textarea><small>Interactive and automated turns use separate native sessions with shared project context.</small><details class="architect-queue"><summary>2 queued messages</summary></details>
  <div class="chat-composer-actions"><button class="app-select" type="button">Claude · Work account</button>
  <button class="app-select" type="button">Project access</button><button class="app-select" type="button">Architect model</button>
  <button class="app-select" type="button">Reasoning effort</button><button type="button">Send</button></div></form></section>`);
for (const zoom of [1, 1.4, 1.5]) {
 document.documentElement.style.setProperty('--ui-zoom', zoom);
 const pane = split.querySelector('.architect-reader'), composer = pane.querySelector('form');
 const input = composer.querySelector('textarea'), buttons = [...composer.querySelectorAll('button')];
 const bounds = composer.getBoundingClientRect();
 architectChecks.push({zoom, formOverflow:composer.scrollHeight-composer.clientHeight,
   controlsFit:[input,...buttons].every(node=>{const r=node.getBoundingClientRect();return r.top>=bounds.top&&r.bottom<=bounds.bottom+1&&r.right<=bounds.right+1;}),
   paneOverflow:pane.scrollWidth-pane.clientWidth});
}
split.querySelector('.architect-reader').remove();
normalReader.hidden=false;
const sidebarChecks = [];
const main = document.querySelector('main'), original = main.innerHTML;
for (const zoom of [0.75, 1, 1.4, 1.5]) {
 document.documentElement.style.setProperty('--ui-zoom', zoom);
 document.querySelector('.shell').classList.add('sidebar-open');
 document.querySelector('aside').hidden = false;
 for (const page of ['repository-workspace','identities-page','agents-panel','automation-page','feedback-page']) {
  main.innerHTML = page==='repository-workspace'?`<div class="projects-page" style="display:contents"><section class="${page}">Page content</section></div>`:page==='feedback-page'?`<div class="email-page-cache" style="display:contents"><section class="${page}">Page content</section></div>`:`<section class="${page}">Page content</section>`;
  const aside = document.querySelector('aside'), rect = aside.getBoundingClientRect();
  const style = getComputedStyle(aside), head = getComputedStyle(aside, '::before');
  sidebarChecks.push({zoom,page,width:rect.width,height:rect.height,left:rect.left,top:rect.top,
   padding:style.padding,headSize:head.backgroundSize,headPosition:head.backgroundPosition,
   headWidth:head.width,headHeight:head.height,mainLeft:main.getBoundingClientRect().left,right:rect.right});
 }
}
main.innerHTML = original;
const shell = document.querySelector('.shell');
const cerberusChecks = [];
for (const zoom of [1, 1.4, 1.5]) {
 document.documentElement.style.setProperty('--ui-zoom', zoom);
 for (const sidebar of [false, true]) {
  shell.classList.toggle('sidebar-open', sidebar);
  shell.querySelector('aside').hidden = !sidebar;
  shell.insertAdjacentHTML('beforeend', '<button class="cerberus-edge-toggle">Cerberus</button>');
  document.body.insertAdjacentHTML('beforeend', '<button class="architect-edge-toggle">Architect</button>');
  const cerberus = shell.querySelector('.cerberus-edge-toggle'), architect = document.querySelector('.architect-edge-toggle');
  const edge1 = cerberus.getBoundingClientRect(), edge2 = architect.getBoundingClientRect();
  const closed = main.getBoundingClientRect();
  cerberus.remove();
  shell.insertAdjacentHTML('beforeend', '<section class="codex-panel chat-message-column cerberus-agent-panel"><header>Hide Cerberus</header><div class="message-display"><div class="codex-messages"><div class="conversation-content">'+Array.from({length:12},(_,i)=>'<article class="codex-message '+(i%2?'assistant':'user')+'"><div>'+('Message '+i+' with a long response. ').repeat(12)+'</div></article>').join('')+'</div></div></div><form class="chat-composer provider-codex"><textarea></textarea><div class="chat-composer-actions"><button>Codex · User account</button><button>App configuration</button><button>GPT model</button><button class="chat-send">↑</button></div></form></section>');
  const panel = shell.querySelector('.cerberus-agent-panel');
  const open = main.getBoundingClientRect(), bounds = panel.getBoundingClientRect();
  const headerTop = panel.querySelector('header').getBoundingClientRect().top;
  const transcript = panel.querySelector('.codex-messages');
  const messages = [...transcript.querySelectorAll('.codex-message')].map(node=>node.getBoundingClientRect());
  const composer = panel.querySelector('.chat-composer').getBoundingClientRect();
  const send = panel.querySelector('.chat-send').getBoundingClientRect();
  const reader = transcript.getBoundingClientRect();
  const messagesStacked = messages.every((message,index)=>!index||message.top>=messages[index-1].bottom-1);
  const readerFits = reader.height>20&&reader.bottom<=composer.top+2&&transcript.scrollHeight>transcript.clientHeight&&transcript.scrollWidth<=transcript.clientWidth+2;
  const composerFits = composer.bottom<=bounds.bottom&&composer.width<=bounds.width&&send.right<=composer.right&&send.top>=composer.top;

  cerberusChecks.push({zoom, sidebar, edgesAligned:Math.abs(edge1.right-edge2.right)<2 && edge2.top>=edge1.bottom,
    closedFills:Math.abs(closed.right-innerWidth)<2, reserved:open.width<closed.width && Math.abs(open.right-bounds.left)<2,
    panelFills:Math.abs(bounds.right-innerWidth)<2 && Math.abs(bounds.bottom-innerHeight)<2, messagesStacked,readerFits,composerFits,headerTop});
  panel.remove();
  architect.remove();
 }
}
JSON.stringify({viewportChecks,sidebarChecks,architectChecks,cerberusChecks});
"""
window = Gtk.OffscreenWindow()
view = WebKit2.WebView()
view.set_size_request(int(sys.argv[1]), int(sys.argv[2]))
window.add(view)
window.show_all()
exit_code = 1

def finished(webview, result):
    global exit_code
    try:
        checks = json.loads(webview.evaluate_javascript_finish(result).to_string())
        rows = checks["viewportChecks"]
        for architect in checks["architectChecks"]:
            assert architect["controlsFit"] and architect["formOverflow"] <= 2 and architect["paneOverflow"] <= 2, architect
        for row in checks["cerberusChecks"]:
            assert all(row[key] for key in ["edgesAligned", "closedFills", "reserved", "panelFills", "messagesStacked", "readerFits", "composerFits"]), row
            assert row["headerTop"] >= 49, row
        reference = {}
        for sidebar in checks["sidebarChecks"]:
            expected = reference.setdefault(sidebar["zoom"], sidebar)
            for field in ["width", "height", "left", "top", "padding", "headSize", "headPosition", "headWidth", "headHeight"]:
                assert sidebar[field] == expected[field], (field, expected, sidebar)
            assert abs(sidebar["right"] - sidebar["mainLeft"]) < 2, sidebar
        for row in rows:
            for pane in row["panes"]:
                assert pane["left"] >= 0 and pane["right"] <= row["width"] + 2, (row["zoom"], pane)
                assert pane["top"] >= 0 and pane["bottom"] <= row["viewport"] + 2, (row["zoom"], pane)
                assert pane["width"] > 30 and pane["height"] > 20, (row["zoom"], pane)
                assert pane["overflow"] <= 2, (row["zoom"], pane)
            assert abs(row["shell"] - row["viewport"]) < 2, row
            assert abs(row["bottomGap"] - row["expectedGap"]) < 2, row
        print(json.dumps({"passed": True, "engine": "WebKitGTK", "window": sys.argv[1:], "zooms": [row["zoom"] for row in rows]}))
        exit_code = 0
    except Exception as error:
        print(str(error), file=sys.stderr)
    Gtk.main_quit()

def loaded(webview, event):
    if event == WebKit2.LoadEvent.FINISHED:
        webview.evaluate_javascript(script, -1, None, None, None, finished)

view.connect("load-changed", loaded)
view.load_html("<style>" + css + "</style>" + html, "file:///")
GLib.timeout_add_seconds(15, lambda: (Gtk.main_quit(), False)[1])
Gtk.main()
sys.exit(exit_code)
