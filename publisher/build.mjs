import {build} from 'esbuild';
import {writeFile} from 'node:fs/promises';
await build({entryPoints:{app:'publisher/main.tsx',account:'publisher/Account.tsx','password-strength':'publisher/password-strength.ts'},bundle:true,minify:true,jsx:'automatic',outdir:'publisher/dist',define:{'process.env.NODE_ENV':'"production"'},loader:{'.svg':'dataurl','.woff2':'file','.woff':'file'}});
await writeFile('publisher/dist/index.html','<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Томедия · Публикация мероприятий</title><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js" defer></script></html>');

