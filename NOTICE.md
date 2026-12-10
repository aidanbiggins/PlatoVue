# Third-party notices

PlatoVue's own code is under the MIT licence in [LICENSE](LICENSE). It is built on the open-source packages below, which `npm install` downloads from npm. None of them is copied into this repository, with two exceptions:

- The UI components in `src/components/ui/` started from [shadcn/ui](https://github.com/shadcn-ui/ui) (MIT) and were changed.
- `server/assistant.bundle.mjs` is a generated bundle (`npm run server:bundle`) that includes code from **date-fns** and **seedrandom**. Their licences are below.

Every package keeps its own licence, in its folder under `node_modules/` after install. Run `npx license-checker --production --summary` to list them all.

## Direct dependencies

| Package | Licence |
|---|---|
| react, react-dom, react-scripts (Create React App) | MIT |
| react-router-dom | MIT |
| @supabase/supabase-js | MIT |
| @radix-ui/react-* (checkbox, collapsible, dialog, dropdown-menu, label, popover, progress, separator, slot, switch, tabs, tooltip) | MIT |
| @dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities | MIT |
| @tanstack/react-virtual | MIT |
| recharts, chart.js, react-chartjs-2 | MIT |
| date-fns, luxon | MIT |
| papaparse | MIT |
| xlsx (SheetJS Community Edition) | Apache-2.0 |
| file-saver | MIT |
| axios | MIT |
| jose | MIT |
| socket.io-client | MIT |
| seedrandom | MIT |
| react-day-picker | MIT |
| react-helmet-async | Apache-2.0 |
| lucide-react | ISC |
| clsx, tailwind-merge, tailwindcss-animate | MIT |
| class-variance-authority | Apache-2.0 |
| @modelcontextprotocol/server | Apache-2.0 |
| @vercel/analytics | MIT |
| @vercel/functions, vercel | Apache-2.0 |
| v0-mcp-node | MIT |
| typescript | Apache-2.0 |
| @types/* | MIT |

## All production packages, by licence

At the time of release, `license-checker --production` counted: MIT 1,314; ISC 83; Apache-2.0 73; CC0-1.0 42; BSD-2-Clause 39; BSD-3-Clause 29; MPL-2.0 7; BlueOak-1.0.0 7; and a few each of 0BSD, Unlicense, Python-2.0, CC-BY-4.0 and BSD. Packages offered under a choice of licences are used under the permissive one: node-forge (BSD-3-Clause, not GPL-2.0), json-schema (BSD-3-Clause, not AFL-2.1), and the (MIT OR CC0-1.0) and (Apache-2.0 OR MPL-1.1) packages.

## Edge Functions

The Supabase Edge Functions in `supabase/functions/` import, at run time, the Deno standard library (MIT) and `@supabase/supabase-js` (MIT) from deno.land and esm.sh.

## Bundled into server/assistant.bundle.mjs

### date-fns (MIT)

```
Copyright (c) 2021 Sasha Koss and Lesha Koss https://kossnocorp.mit-license.org

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### seedrandom (MIT)

```
Copyright (c) 2019 David Bau

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Trademarks

Greenhouse, iCIMS, Lever, Workday, BrightHire, Metaview, Juicebox, Claude, OpenAI, Supabase and Vercel are trademarks of their owners. They are named only to say what PlatoVue works with; this project is not made, endorsed or supported by any of them.
