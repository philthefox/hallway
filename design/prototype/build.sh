#!/bin/sh
# Joins prototype/src into prototype/index.html. The result needs no build and makes no requests.
cd "$(dirname "$0")" || exit 1
python3 - <<'PY'
import glob,re
src='src/'
head=open(src+'00-head.html').read(); body=open(src+'10-body.html').read()
tokens=open('../tokens.css').read(); comp=open(src+'_preview-components.css').read(); sprite=open(src+'_sprite.svg').read()
js='\n'.join(open(f).read() for f in sorted(glob.glob(src+'[2-9]0-*.js')))
out=head.replace('/*@TOKENS*/',tokens).replace('/*@COMPONENTS*/',comp)+body.replace('<!--@SPRITE-->',sprite).replace('/*@JS*/',"'use strict';\n"+js)
assert '</script' not in js
open('index.html','w').write(out)
print('index.html',len(out.encode()),'bytes')
PY
