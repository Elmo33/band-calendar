#!/bin/sh
# Puts the two versions, with made-up bookings, in the folder given as $1.
set -e
cd "$(dirname "$0")/.."
mkdir -p "$1"
cp public/app.js public/text.js public/style.css lib/core.js preview/demo.js preview/*.png "$1"
cat >> "$1/style.css" <<'CSS'
#versions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 20px; background: #ece7dc; color: #121110; font-size: 15px; }
#versions a { display: flex; align-items: center; min-height: 44px; padding: 0 14px; border: 1px solid #121110; border-radius: 3px; color: inherit; font-weight: 700; text-decoration: none; }
#versions a[aria-current] { background: #121110; color: #ece7dc; }
#versions span { flex: 1 1 220px; }
@media (max-width: 620px) { #versions { padding: 8px 12px; } #versions a { flex: 1 1 40%; justify-content: center; padding: 0 6px; } #versions span { font-size: 14px; } }
CSS
sed -e 's#<title>.*</title>#<title>Booked days, two versions</title>\n<meta name="claude:search" content="Two clickable versions of a shared band rehearsal calendar, dark with one colour per band. Version A is a month with booked days filled in; version B is a week with days against hours. All bookings are made up and nothing is saved.">#' \
  -e 's#<body>#<body>\n<div id="versions"><a href="\#month">A: month</a><a href="\#week">B: week</a><span>Made-up bookings. Try anything, nothing is saved.</span></div>#' \
  -e 's#<script type="module" src="app.js">#<script type="module" src="demo.js"></script>\n<script type="module" src="app.js">#' \
  public/index.html > "$1/index.html"
