import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { formatOf, ingest } from './ingest.ts';
import { findSpan, sentencesOf, spanTree, walk } from './span.ts';

const DOC = '# Title\n\nFirst point here. A second one follows.\n\n- item one\n\n## Next\nDr. Ruth Okafor left at 5 p.m. on Monday.\n';

describe('spanTree', () => {
  it('slices the source exactly at every level', () => {
    for (const s of walk(spanTree(DOC))) if (s.kind !== 'section') expect(DOC.slice(s.start, s.end)).toBe(s.text);
  });
  it('gives sentences stable ids and a parse', () => {
    const tree = spanTree(DOC);
    expect(sentencesOf(tree).map((s) => s.id)).toEqual(['p2.s1', 'p2.s2', 'p3.s1', 'p5.s1']);
    expect(findSpan(tree, 'p2.s2')?.text).toBe('A second one follows.');
    expect(findSpan(tree, 'p2.s2')?.deps?.some((d) => d.rel === 'root')).toBe(true);
  });
});

describe('ingest', () => {
  it('reads markdown and strips a byte order mark', async () => {
    expect(await ingest(new TextEncoder().encode('\uFEFFa\r\nb'), 'md')).toBe('a\nb');
  });
  it('reads a Word file, one line per paragraph', async () => {
    const zip = new JSZip();
    const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
    zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${p('First line.')}${p('Second &amp; last.')}</w:body></w:document>`);
    expect(await ingest(await zip.generateAsync({ type: 'uint8array' }), formatOf('A.DOCX'))).toBe('First line.\nSecond & last.\n');
  });
  it('refuses formats it cannot read', () => {
    expect(() => formatOf('scan.pdf')).toThrow(/\.docx, \.md or \.txt/);
  });
});
