#!/usr/bin/env bash
# 在服务器上执行：用刚上传的 tar 替换站点目录并重启静态服务
set -e
SITE=/home/sanguo/sanguo-site
SERVE=/home/sanguo/sanguo-serve
TARBALL=/home/sanguo/sanguo-upload.tar.gz

rm -rf "$SITE.new"
mkdir -p "$SITE.new"
tar -xzf "$TARBALL" -C "$SITE.new"
rm -rf "$SITE.old"
if [ -d "$SITE" ]; then mv "$SITE" "$SITE.old"; fi
mv "$SITE.new" "$SITE"
rm -f "$TARBALL"

pkill -f "sanguo-serve/server.py" 2>/dev/null || true
sleep 0.5
"$SERVE/start.sh"
sleep 1

code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:18080/ || echo 000)
echo "本地自检 HTTP $code"
[ "$code" = "200" ]
