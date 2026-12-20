# Hôte de barre d'état minimal (rôle du panneau du bureau) : un StatusNotifierWatcher qui enregistre les icônes,
# plus un client pour lire leurs propriétés et leur menu dbusmenu, et cliquer une entrée. Python pur (jeepney).
import threading
from jeepney import DBusAddress, MessageType, HeaderFields, new_method_call, new_method_return, new_signal, Properties
from jeepney.bus_messages import message_bus
from jeepney.io.blocking import open_dbus_connection

WATCHER_PATH = '/StatusNotifierWatcher'
WATCHER_IFACE = 'org.kde.StatusNotifierWatcher'
INTROSPECT = """<node><interface name="org.kde.StatusNotifierWatcher">
<method name="RegisterStatusNotifierItem"><arg type="s" direction="in"/></method>
<method name="RegisterStatusNotifierHost"><arg type="s" direction="in"/></method>
<property name="RegisteredStatusNotifierItems" type="as" access="read"/>
<property name="IsStatusNotifierHostRegistered" type="b" access="read"/>
<property name="ProtocolVersion" type="i" access="read"/>
<signal name="StatusNotifierItemRegistered"><arg type="s"/></signal>
<signal name="StatusNotifierItemUnregistered"><arg type="s"/></signal>
<signal name="StatusNotifierHostRegistered"/>
</interface></node>"""


class Watcher:
    def __init__(self):
        self.items = []  # (service, path)
        self.conn = open_dbus_connection(bus='SESSION')
        r = self.conn.send_and_get_reply(message_bus.RequestName(WATCHER_IFACE))
        assert r.body[0] in (1, 4), r.body
        self.registered = threading.Event()
        threading.Thread(target=self.loop, daemon=True).start()

    def props(self):
        return {
            'RegisteredStatusNotifierItems': ('as', [f'{s}{p}' for s, p in self.items]),
            'IsStatusNotifierHostRegistered': ('b', True),
            'ProtocolVersion': ('i', 0),
        }

    def loop(self):
        while True:
            msg = self.conn.receive()
            h = msg.header
            if h.message_type != MessageType.method_call:
                continue
            member = h.fields.get(HeaderFields.member)
            iface = h.fields.get(HeaderFields.interface)
            sender = h.fields.get(HeaderFields.sender)
            if member == 'RegisterStatusNotifierItem':
                arg = msg.body[0]
                service, path = (sender, arg) if arg.startswith('/') else (arg, '/StatusNotifierItem')
                self.items.append((service, path))
                self.conn.send(new_method_return(msg))
                self.conn.send(new_signal(DBusAddress(WATCHER_PATH, interface=WATCHER_IFACE), 'StatusNotifierItemRegistered', 's', (service + path,)))
                self.registered.set()
            elif member == 'RegisterStatusNotifierHost':
                self.conn.send(new_method_return(msg))
            elif iface == 'org.freedesktop.DBus.Properties' and member == 'Get':
                self.conn.send(new_method_return(msg, 'v', (self.props()[msg.body[1]],)))
            elif iface == 'org.freedesktop.DBus.Properties' and member == 'GetAll':
                self.conn.send(new_method_return(msg, 'a{sv}', (self.props(),)))
            elif member == 'Introspect':
                self.conn.send(new_method_return(msg, 's', (INTROSPECT,)))
            else:
                self.conn.send(new_method_return(msg))


class Item:
    """L'icône d'une application, vue comme un panneau la voit."""

    def __init__(self, service, path):
        self.conn = open_dbus_connection(bus='SESSION')
        self.addr = DBusAddress(path, bus_name=service, interface='org.kde.StatusNotifierItem')

    def prop(self, name):
        return self.conn.send_and_get_reply(Properties(self.addr).get(name)).body[0][1]

    def menu_addr(self):
        return DBusAddress(self.prop('Menu'), bus_name=self.addr.bus_name, interface='com.canonical.dbusmenu')

    def menu(self):
        """[(id, libellé, actif, type)] dans l'ordre du menu."""
        reply = self.conn.send_and_get_reply(new_method_call(self.menu_addr(), 'GetLayout', 'iias', (0, -1, [])))
        _, (_, _, children) = reply.body
        out = []
        for _, (cid, props, _) in children:
            p = {k: v[1] for k, v in props.items()}
            out.append((cid, p.get('label', ''), p.get('enabled', True), p.get('type', 'standard')))
        return out

    def click(self, label_start):
        for cid, label, enabled, kind in self.menu():
            if kind != 'separator' and label.replace('__', '_').startswith(label_start):
                self.conn.send_and_get_reply(new_method_call(self.menu_addr(), 'Event', 'isvu', (cid, 'clicked', ('i', 0), 0)))
                return label
        raise KeyError(label_start)

    def activate(self):
        self.conn.send_and_get_reply(new_method_call(self.addr, 'Activate', 'ii', (0, 0)))
