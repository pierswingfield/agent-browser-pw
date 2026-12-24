FROM ghcr.io/m1k1o/neko/base:3.2.0
COPY supervisord.conf /etc/neko/supervisord.conf
COPY start.sh /viewer-start.sh
COPY bar.js style.css /var/www/
COPY patch.py /tmp/patch.py
RUN python3 /tmp/patch.py && rm /tmp/patch.py && install -d -o neko -g neko /sessions
