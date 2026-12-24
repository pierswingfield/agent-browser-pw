"""Print the active browser window's title and geometry as JSON whenever it changes."""
import ctypes as C, json, sys, time
x = C.CDLL('libX11.so.6'); x.XOpenDisplay.restype = C.c_void_p; x.XDefaultRootWindow.restype = x.XInternAtom.restype = C.c_ulong
D = C.c_void_p(x.XOpenDisplay(sys.argv[1].encode())); R = C.c_ulong(x.XDefaultRootWindow(D))
H = C.CFUNCTYPE(C.c_int, C.c_void_p, C.c_void_p); h = H(lambda a, b: 0); x.XSetErrorHandler(h)  # windows can vanish mid-query
A = lambda n: C.c_ulong(x.XInternAtom(D, n, 0)); ACT, NAME = A(b'_NET_ACTIVE_WINDOW'), A(b'_NET_WM_NAME')
def prop(w, a):
    t, f, n, l, p = C.c_ulong(), C.c_int(), C.c_ulong(), C.c_ulong(), C.c_void_p()
    if x.XGetWindowProperty(D, w, a, C.c_long(0), C.c_long(1024), 0, C.c_ulong(0), C.byref(t), C.byref(f), C.byref(n), C.byref(l), C.byref(p)) or not p.value: return None
    v = C.cast(p, C.POINTER(C.c_ulong))[0] if f.value == 32 else C.string_at(p, n.value); x.XFree(p); return v
def geo(w):
    r, v = C.c_ulong(), [C.c_int(), C.c_int()] + [C.c_uint() for _ in range(4)]
    return [q.value for q in v[:4]] if x.XGetGeometry(D, w, C.byref(r), *[C.byref(q) for q in v]) else None
last = None
while True:
    a = prop(R, ACT)
    if a:
        w, g, s = C.c_ulong(a), geo(C.c_ulong(a)), geo(R); ox, oy, c = C.c_int(), C.c_int(), C.c_ulong()
        if g and s:
            x.XTranslateCoordinates(D, w, R, 0, 0, C.byref(ox), C.byref(oy), C.byref(c))
            o = json.dumps({'name': (prop(w, NAME) or b'').decode('utf-8', 'replace'), 'x': ox.value, 'y': oy.value, 'w': g[2], 'h': g[3], 'screen': s[2:]})
            if o != last: print(o, flush=True); last = o
    time.sleep(.3)
