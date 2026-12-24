"""Move every top-level window on a display to the top-left corner. Usage: pin_windows.py :110

Firefox can reopen at a remembered or centred position, which leaves it partly off a phone-sized screen.
Runs as its own process because Xlib exits the caller on an X error (e.g. a window closing mid-move).
"""
import ctypes as C
import sys

x = C.CDLL('libX11.so.6')
x.XOpenDisplay.restype = C.c_void_p
x.XDefaultRootWindow.restype = x.XInternAtom.restype = C.c_ulong
d = C.c_void_p(x.XOpenDisplay(sys.argv[1].encode()))
if not d: sys.exit('cannot open display')
root = C.c_ulong(x.XDefaultRootWindow(d))
clients = C.c_ulong(x.XInternAtom(d, b'_NET_CLIENT_LIST', 0))
kind, fmt, count, left, data = C.c_ulong(), C.c_int(), C.c_ulong(), C.c_ulong(), C.POINTER(C.c_ulong)()
x.XGetWindowProperty(d, root, clients, C.c_long(0), C.c_long(256), 0, C.c_ulong(33), C.byref(kind), C.byref(fmt), C.byref(count), C.byref(left), C.byref(data))
for i in range(count.value): x.XMoveWindow(d, C.c_ulong(data[i]), 0, 0)
x.XSync(d, 0)
print('moved', count.value)
