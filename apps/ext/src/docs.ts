import { startCapture } from './client.ts';

// Key presses in Google Docs go to a hidden same-origin frame. The page itself is a canvas.
startCapture({
  mayBePartial: false,
  ref() {
    // `/u/1/` picks the signed-in account and has to stay in the export link.
    const m = /^\/document(\/u\/\d+)?\/d\/([\w-]+)\/edit/.exec(location.pathname);
    if (!m) return null;
    return {
      doc_id: `gdoc-${m[2]}`,
      surface: 'google-docs',
      title: document.title.replace(/ [-–] Google Docs$/, '') || 'Google document',
      export_url: `${location.origin}/document${m[1] ?? ''}/d/${m[2]}/export?format=txt`,
    };
  },
  inputDocuments() {
    return [...document.querySelectorAll<HTMLIFrameElement>('iframe.docs-texteventtarget-iframe')]
      .map((f) => f.contentDocument)
      .filter((d): d is Document => d !== null);
  },
  read: () => null,
});
