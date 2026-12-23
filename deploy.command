#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
command -v npx >/dev/null || { echo 'กรุณาติดตั้ง Node.js 22 หรือใหม่กว่า จาก https://nodejs.org แล้วเปิดอีกครั้ง'; exit 1; }
vc(){ npx --yes vercel@69.8.0 "$@"; }
vc whoami || vc login
if [ ! -f .vercel/project.json ]; then
 echo "เลือกบัญชี แล้วสร้างโปรเจกต์ใหม่สำหรับกิจกรรมนี้ ใช้โฟลเดอร์ ./"
 vc link
fi
echo "เชื่อม Upstash Redis กับ Production ของโปรเจกต์นี้ใน Vercel Dashboard หากยังไม่มี"
echo "ตรวจสอบค่าบริการก่อนยืนยัน เลือกแผนฟรีหากมี"
open https://vercel.com/dashboard || true
read -rp 'เมื่อเชื่อม Redis แล้ว กด Enter เพื่อดำเนินการต่อ ' _
checkvars(){ vc env ls production 2>&1; }
vars=$(checkvars)
if ! grep -Eq 'KV_REST_API_URL|UPSTASH_REDIS_REST_URL' <<<"$vars" || ! grep -Eq 'KV_REST_API_TOKEN|UPSTASH_REDIS_REST_TOKEN' <<<"$vars"; then
 echo 'ยังไม่พบตัวแปร Redis REST URL และ TOKEN โปรดเชื่อมฐานข้อมูลแล้วเปิดใหม่'; exit 1
fi
if ! grep -q GIFT_HOST <<<"$vars"; then
 read -rsp 'ตั้งรหัสผู้จัด ใช้ตัวอักษรอังกฤษและตัวเลขอย่างน้อย 12 ตัว แล้วกด Enter (จะไม่แสดงรหัส) ' pin
 echo
 [[ "$pin" =~ ^[a-zA-Z0-9]{12,}$ ]] || { echo 'รูปแบบรหัสไม่ถูกต้อง'; exit 1; }
 printf '%s' "$pin" | vc env add GIFT_HOST production --sensitive
 unset pin
fi
echo 'ตรวจชื่อโปรเจกต์ก่อนเผยแพร่'
cat .vercel/project.json
echo
read -rp 'พิมพ์ DEPLOY เพื่อเผยแพร่ Production ตามสิทธิ์ที่ตั้งใน Vercel ' answer
[ "$answer" = DEPLOY ] || exit 0
vc deploy --prod
