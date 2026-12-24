#!/bin/sh
# Start neko once the browser's display exists. Screen capture needs shared memory with that exact browser container:
# without it neko shows garbage. If the browser container has restarted since, stop, so Docker restarts this one and it reattaches.
until [ -S "/tmp/.X11-unix/X${DISPLAY#:}" ] && [ -s /tmp/.X11-unix/ipc-namespace ]; do sleep 1; done
if [ "$(cat /tmp/.X11-unix/ipc-namespace)" != "$(readlink /proc/self/ns/ipc)" ]; then
  echo "browser container restarted, reattaching"; sleep 2; exec supervisorctl shutdown
fi
exec /usr/bin/neko serve --server.static /var/www
