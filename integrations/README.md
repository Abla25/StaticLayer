# StaticLayer — framework integrations

Drop-in components for the most common static-site frameworks. Every template
renders the exact same widget: a `<div data-staticlayer>` plus the script tag,
with the attributes you configure. Nothing else — no tracking, no extra
dependencies, no server-side code.

**Ready-made component files** (copy them into your project):
`astro/Comment.astro`, `react/Comment.tsx`, `vue/Comment.vue`,
`hugo/comments.html`, `jekyll/comments.html`. The snippets below are the same
code inline for quick reference.

| Framework | File | Usage |
|---|---|---|
| [Astro](#astro) | `astro/Comment.astro` | `<Comment endpoint="https://comments.example.com" />` |
| [React / Next.js](#react--nextjs) | `react/Comment.tsx` | `<Comments endpoint="https://comments.example.com" />` |
| [Vue / Nuxt](#vue--nuxt) | `vue/Comment.vue` | `<Comments endpoint="https://comments.example.com" />` |
| [Hugo](#hugo) | `hugo/comments.html` | `{{ partial "comments.html" (dict "endpoint" "https://comments.example.com") }}` |
| [Jekyll](#jekyll) | `jekyll/comments.html` | `{% include comments.html endpoint="https://comments.example.com" %}` |

## Shared options

All templates accept the same options (see the main widget docs in
`docs/` and on the site):

- `endpoint` — your Worker URL (required, e.g. `https://comments.example.com`)
- `articlePath` — optional; default = the page's own URL
- `reactions` — optional emoji set, e.g. `👍,❤️,🎉` (renders the reaction bar)
- `reactionsOnly` — optional; renders a standalone reaction bar
- `pollId` — optional; renders a standalone poll instead of comments
- `pollStyle` / `pollResults` — poll display options
- `sort` — `newest | oldest | best` (default `newest`)
- `reactionsPosition` — `top | bottom` (default `bottom`)
- `lang` — `en | it | de | auto` (default `auto`)
- `theme` — `auto | light | dark`
- `accent` / `accent2` — brand colors
- `radius` — corner radius in px (default 14)
- `maxWidth` — container width in px (default 640)

## Astro

```astro
---
// integrations/astro/Comment.astro
interface Props {
  endpoint: string;
  articlePath?: string;
  reactions?: string;
  pollId?: string;
  pollStyle?: string;
  pollResults?: string;
  sort?: string;
  reactionsPosition?: string;
  lang?: string;
  theme?: string;
  accent?: string;
  radius?: string;
  maxWidth?: string;
}
const { endpoint, articlePath, reactions, pollId, pollStyle, pollResults, sort, reactionsPosition, lang, theme, accent, accent2, radius, maxWidth } = Astro.props;
// Pass props as attributes with object spread: Astro escapes attribute values.
// Never concatenate props into raw HTML (set:html bypasses escaping).
const rawAttrs = {
  'data-staticlayer': '',
  'data-endpoint': endpoint,
  'data-article-path': articlePath,
  'data-reactions': reactions,
  'data-poll-id': pollId,
  'data-poll-style': pollStyle,
  'data-poll-results': pollResults,
  'data-comments-sort': sort,
  'data-reactions-position': reactionsPosition,
  'data-lang': lang && lang !== 'auto' ? lang : undefined,
  'data-theme': theme && theme !== 'auto' ? theme : undefined,
  'data-accent': accent,
  'data-accent-2': accent2,
  'data-radius': radius,
  'data-max-width': maxWidth,
};
const attrs = Object.fromEntries(Object.entries(rawAttrs).filter(([, v]) => v != null));
---
<div {...attrs}></div>
<script src={`${endpoint}/widget.js`} defer />
```

Usage:

```astro
---
import Comment from '../components/Comment.astro';
---
<Comment endpoint="https://comments.example.com" reactions="👍,❤️,🎉" />
```

## React / Next.js

```tsx
// integrations/react/Comment.tsx
type CommentProps = {
  endpoint: string;
  articlePath?: string;
  reactions?: string;
  reactionsOnly?: boolean;
  pollId?: string;
  pollStyle?: 'bars' | 'percent' | 'counts' | 'minimal';
  pollResults?: 'after' | 'always';
  sort?: 'newest' | 'oldest' | 'best';
  reactionsPosition?: 'top' | 'bottom';
  lang?: 'en' | 'it' | 'de' | 'auto';
  theme?: 'auto' | 'light' | 'dark';
  accent?: string;
  radius?: string;
  maxWidth?: string;
};

export function Comments(props: CommentProps) {
  const { endpoint, reactionsOnly, pollId, ...rest } = props;
  const attrs = {
    'data-staticlayer': '',
    'data-endpoint': endpoint,
    ...(rest.articlePath && { 'data-article-path': rest.articlePath }),
    ...(rest.reactions && { 'data-reactions': rest.reactions }),
    ...(reactionsOnly && { 'data-reactions-only': '' }),
    ...(rest.reactionsPosition && { 'data-reactions-position': rest.reactionsPosition }),
    ...(pollId && { 'data-poll-id': pollId }),
    ...(rest.pollStyle && { 'data-poll-style': rest.pollStyle }),
    ...(rest.pollResults && { 'data-poll-results': rest.pollResults }),
    ...(rest.sort && { 'data-comments-sort': rest.sort }),
    ...(rest.lang && rest.lang !== 'auto' && { 'data-lang': rest.lang }),
    ...(rest.theme && rest.theme !== 'auto' && { 'data-theme': rest.theme }),
    ...(rest.accent && { 'data-accent': rest.accent }),
    ...(rest.radius && { 'data-radius': rest.radius }),
    ...(rest.maxWidth && { 'data-max-width': rest.maxWidth }),
  };
  return (
    <>
      <div {...attrs} />
      <script src={`${endpoint}/widget.js`} defer />
    </>
  );
}
```

Usage (Next.js app router — must render client-side or as a plain script):

```tsx
import { Comments } from '@/components/Comment';

export default function Post() {
  return <Comments endpoint="https://comments.example.com" reactions="👍,❤️,🎉" sort="best" />;
}
```

## Vue / Nuxt

```vue
<!-- integrations/vue/Comment.vue -->
<script setup>
defineProps({
  endpoint: { type: String, required: true },
  articlePath: { type: String, default: '' },
  reactions: { type: String, default: '' },
  pollId: { type: String, default: '' },
  pollStyle: { type: String, default: '' },
  pollResults: { type: String, default: '' },
  sort: { type: String, default: '' },
  reactionsPosition: { type: String, default: '' },
  lang: { type: String, default: '' },
  theme: { type: String, default: '' },
  accent: { type: String, default: '' },
  radius: { type: String, default: '' },
  maxWidth: { type: String, default: '' },
});

function attrs(p) {
  const a = { 'data-staticlayer': '', 'data-endpoint': p.endpoint };
  if (p.articlePath) a['data-article-path'] = p.articlePath;
  if (p.reactions) a['data-reactions'] = p.reactions;
  if (p.pollId) a['data-poll-id'] = p.pollId;
  if (p.pollStyle) a['data-poll-style'] = p.pollStyle;
  if (p.pollResults) a['data-poll-results'] = p.pollResults;
  if (p.sort) a['data-comments-sort'] = p.sort;
  if (p.reactionsPosition) a['data-reactions-position'] = p.reactionsPosition;
  if (p.lang && p.lang !== 'auto') a['data-lang'] = p.lang;
  if (p.theme && p.theme !== 'auto') a['data-theme'] = p.theme;
  if (p.accent) a['data-accent'] = p.accent;
  if (p.radius) a['data-radius'] = p.radius;
  if (p.maxWidth) a['data-max-width'] = p.maxWidth;
  return a;
}
</script>

<template>
  <div>
    <div v-bind="attrs($props)"></div>
    <script :src="endpoint + '/widget.js'" defer />
  </div>
</template>
```

## Hugo

```html
<!-- integrations/hugo/comments.html -->
<!-- Usage: {{ partial "comments.html" (dict "endpoint" "https://comments.example.com" "reactions" "👍,❤️,🎉") }} -->
<!-- Attribute values are escaped by Go's html/template attribute escaping. -->
<div data-staticlayer
  data-endpoint="{{ .endpoint }}"
  {{ with .articlePath }}data-article-path="{{ . }}"{{ end }}
  {{ with .reactions }}data-reactions="{{ . }}"{{ end }}
  {{ with .pollId }}data-poll-id="{{ . }}"{{ end }}
  {{ with .sort }}data-comments-sort="{{ . }}"{{ end }}
  {{ with .reactionsPosition }}data-reactions-position="{{ . }}"{{ end }}
  {{ with .lang }}{{ if ne . "auto" }}data-lang="{{ . }}"{{ end }}{{ end }}
  {{ with .theme }}{{ if ne . "auto" }}data-theme="{{ . }}"{{ end }}{{ end }}
  {{ with .accent }}data-accent="{{ . }}"{{ end }}
  {{ with .accent2 }}data-accent-2="{{ . }}"{{ end }}
></div>
<script src="{{ .endpoint }}/widget.js" defer></script>
```

## Jekyll

```html
<!-- integrations/jekyll/comments.html -->
<!-- Usage: {% include comments.html endpoint="https://comments.example.com" reactions="👍,❤️,🎉" %} -->
<!-- Attribute values are escaped with the Liquid `escape` filter. -->
<div data-staticlayer
  data-endpoint="{{ include.endpoint | escape }}"
  {% if include.articlePath %}data-article-path="{{ include.articlePath | escape }}"{% endif %}
  {% if include.reactions %}data-reactions="{{ include.reactions | escape }}"{% endif %}
  {% if include.pollId %}data-poll-id="{{ include.pollId | escape }}"{% endif %}
  {% if include.sort %}data-comments-sort="{{ include.sort | escape }}"{% endif %}
  {% if include.reactionsPosition %}data-reactions-position="{{ include.reactionsPosition | escape }}"{% endif %}
  {% if include.accent %}data-accent="{{ include.accent | escape }}"{% endif %}
></div>
<script src="{{ include.endpoint | escape }}/widget.js" defer></script>
```
