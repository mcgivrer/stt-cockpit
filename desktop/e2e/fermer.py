# Ferme une fenêtre comme le gestionnaire de fenêtres (WM_DELETE_WINDOW), d'après son titre.
import sys
from Xlib import X, display, protocol
d = display.Display()
DELETE, PROTO = d.intern_atom('WM_DELETE_WINDOW'), d.intern_atom('WM_PROTOCOLS')
def walk(w):
    yield w
    for c in w.query_tree().children:
        yield from walk(c)
n = 0
for w in walk(d.screen().root):
    try:
        name = w.get_wm_name()
    except Exception:
        continue
    if name and sys.argv[1] in str(name) and DELETE in (w.get_wm_protocols() or []):
        w.send_event(protocol.event.ClientMessage(window=w, client_type=PROTO, data=(32, [DELETE, X.CurrentTime, 0, 0, 0])))
        n += 1
d.flush()
print(f'{n} fenêtre(s) fermée(s)')
