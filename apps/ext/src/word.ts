import { sha256Hex } from '@draftwake/core/record';
import { startCapture } from './client.ts';

const editor = () => document.querySelector('#WACViewPanel_EditingElement, .WACViewPanel_EditingElement');

/** The file's address on OneDrive or SharePoint, which stays the same between visits. */
function fileKey(): string | null {
  for (const [k, v] of new URLSearchParams(location.search)) if (k.toLowerCase() === 'wopisrc') return v;
  return null;
}

startCapture({
  // Word for the web builds long documents page by page.
  mayBePartial: true,
  ref() {
    const key = fileKey();
    if (!key || !editor()) return null;
    const title = document.querySelector('[data-unique-id="DocumentTitleContent"], #documentTitle')?.textContent?.trim();
    return { doc_id: `word-${sha256Hex(key).slice(0, 32)}`, surface: 'word', title: title || 'Word document', export_url: null };
  },
  inputDocuments: () => (editor() ? [document] : []),
  read() {
    const paragraphs = [...(editor()?.querySelectorAll('.Paragraph') ?? [])];
    if (paragraphs.length === 0) return undefined;
    return paragraphs
      .map((p) => {
        const copy = p.cloneNode(true) as Element;
        // Word closes every paragraph with a marker that is not part of the text.
        for (const mark of copy.querySelectorAll('.EOP, .ListMarkerWrappingSpan')) mark.remove();
        return (copy.textContent ?? '').replace(/[\u200b\ufeff]/g, '').replace(/\u00a0/g, ' ');
      })
      .join('\n');
  },
});
