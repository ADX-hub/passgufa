// Writes public/licences.txt: the licence texts for everything by other people
// that is sent to people's browsers. Run `npm run licences` after changing one.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim()
const licenceOf = (name) => {
  const file = readdirSync(new URL(`../node_modules/${name}/`, import.meta.url)).find((one) => /^licen[cs]e/i.test(one))
  return read(`node_modules/${name}/${file}`)
}

const parts = [
  ['React, React DOM and Scheduler', licenceOf('react')],
  ['hash-wasm', licenceOf('hash-wasm')],
  ['Figtree font', licenceOf('@fontsource-variable/figtree')],
  ['List of common passwords', read('src/account/commonPasswords.LICENSE.txt')],
  [
    'Brand icons',
    `Most icons: Simple Icons, https://simpleicons.org, CC0 1.0,
https://creativecommons.org/publicdomain/zero/1.0/

The Android robot is reproduced or modified from work created and shared by
Google and used according to terms described in the Creative Commons 3.0
Attribution License, https://creativecommons.org/licenses/by/3.0/

LinkedIn, Amazon, Microsoft, Yahoo, Slack and Skype: Font Awesome Free 7 by
@fontawesome, https://fontawesome.com, Copyright Fonticons, Inc., CC BY 4.0,
https://creativecommons.org/licenses/by/4.0/. Colours and margins were changed.

Brand names and logos belong to their owners, who do not endorse this app.`,
  ],
]
const line = '='.repeat(70)
writeFileSync(
  new URL('../public/licences.txt', import.meta.url),
  `PassGufa's own code: MIT licence, Copyright (c) 2026 Abhishek Debnath.

It also uses these works by other people, which keep their own licences.\n\n${parts.map(([name, text]) => `${line}\n${name}\n${line}\n\n${text}\n`).join('\n')}`,
)
console.log(`${parts.length} licences written`)
