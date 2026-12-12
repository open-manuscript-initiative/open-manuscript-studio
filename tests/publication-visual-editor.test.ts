import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assignPublicationShortcut, DEFAULT_PUBLICATION_SHORTCUTS, matchPublicationShortcut, normalizePublicationShortcuts, readPublicationShortcuts, savePublicationShortcuts, publicationShortcutIds, PUBLICATION_SHORTCUTS_KEY } from '../src/components/publicationShortcuts.ts';
import { createPublicationCommandRegistry, executePublicationCommand, publicationCommandDefinitions, publicationCommandAvailable, publicationCommandCategories } from '../src/components/publicationCommands.ts';
import { type PublicationToolId, activePublicationArrangement, defaultPublicationWorkspacePreferences, moveWorkspaceItem, normalizePublicationArrangement, publicationToolGroups, publicationTools, publicationWorkspacePresets, readPublicationWorkspacePreferences, savePublicationWorkspacePreferences, PUBLICATION_ARRANGEMENT_KEY, PUBLICATION_DOCK_WIDTH, PUBLICATION_WORKSPACE_STORAGE_KEY, normalizePublicationDockWidth, publicationPanelIds, publicationPanelAvailable, publicationWorkspaceRegions, readPublicationDockWidth, savePublicationDockWidth } from '../src/components/publicationWorkspaceLayout.ts';
import { collectPublicationResources } from '../src/model/publicationResources.ts';
import { createTestManuscript } from './testManuscriptFixture.ts';
import { createAssetMetadata } from '../src/model/assets.ts';
import { createImageBlock } from '../src/model/visualBlocks.ts';
import { resolvePublicationProfile } from '../src/model/publicationProfile.ts';
import { createPublicationMatter, PUBLICATION_MATTER_EXTENSION } from '../src/model/publicationMatter.ts';
import { publicationCharacterGroups, publicationCodePointLabel, publicationUnicodeCharacter } from '../src/model/publicationUnicodeCharacters.ts';
import { DEFAULT_PUBLICATION_VIEW_OPTIONS, normalizeGridSpacing } from '../src/components/publicationViewOptions.ts';
import { screenImageBudget, screenImageRendition, screenRenditionSize } from '../src/services/screenImageRendition.ts';
import { inspectRasterHeader } from '../src/services/rasterHeaderEvidence.ts';
import { runBoundedLocalWorker, type LocalWorkerPort } from '../src/services/boundedLocalWorker.ts';
import { decodeScreenImageWorkerReply } from '../src/services/screenImageWorkerProtocol.ts';
import { inspectLocalPublicationAsset } from '../src/services/publicationResourceEvidence.ts';

import { coalescePublicationTextLines, paginatePublicationBlocks, createIncrementalPublicationPaginator, type PublicationFlowBlock } from '../src/components/publicationPageLayout.ts';
import {
  resolvePublicationParagraphStyle,
  type PublicationParagraphStyleCollection,
  type ResolvedPublicationParagraphStyle,
} from '../src/model/publicationParagraphStyles.ts';
import { cssStringLiteral } from '../src/services/embeddedCss.ts';
import {
  hyphenatePrintText,
  resolvePrintHyphenationModule,
} from '../src/services/printHyphenation.ts';
import {
  fallbackSystemFontFamilies,
  groupSystemFontFaces,
  inferSystemFontFaceStyle,
  preferredSystemFontFace,
} from '../src/services/systemFonts.ts';

const styleEditor = readFileSync(
  new URL('../src/components/PublicationStyleEditor.tsx', import.meta.url),
  'utf8',
);
const inDesignParagraphStyles = readFileSync(
  new URL('../src/components/InDesignParagraphStyleSettings.tsx', import.meta.url),
  'utf8',
);
const documentCanvas = readFileSync(
  new URL('../src/components/PublicationDocumentCanvas.tsx', import.meta.url),
  'utf8',
);
const sectionRuler = readFileSync(
  new URL('../src/components/PublicationSectionRuler.tsx', import.meta.url),
  'utf8',
);
const viewOptionsModule = readFileSync(
  new URL('../src/components/publicationViewOptions.ts', import.meta.url),
  'utf8',
);
const assetBackedImage = readFileSync(
  new URL('../src/components/AssetBackedImage.tsx', import.meta.url),
  'utf8',
);
const visualBlockEditor = readFileSync(
  new URL('../src/components/VisualBlockEditor.tsx', import.meta.url),
  'utf8',
);
const frameEditor = readFileSync(
  new URL('../src/components/PublicationFrameEditor.tsx', import.meta.url),
  'utf8',
);
const nonPrintingMarks = readFileSync(
  new URL('../src/editor/nonPrintingMarks.ts', import.meta.url),
  'utf8',
);
const zoomControl = readFileSync(
  new URL('../src/components/EditorZoomControl.tsx', import.meta.url),
  'utf8',
);
const htmlSectionsEditor = readFileSync(
  new URL('../src/components/PublicationHtmlSectionsEditor.tsx', import.meta.url),
  'utf8',
);
const editorStyles = readFileSync(
  new URL('../src/components/PublicationStyleEditor.css', import.meta.url),
  'utf8',
);
const exportRenderer = readFileSync(
  new URL('../src/services/publicationStyleExport.ts', import.meta.url),
  'utf8',
);
const hyphenationRenderer = readFileSync(
  new URL('../src/services/printHyphenation.ts', import.meta.url),
  'utf8',
);
const systemFonts = readFileSync(
  new URL('../src/services/systemFonts.ts', import.meta.url),
  'utf8',
);
const studioMenu = readFileSync(
  new URL('../src/components/StudioMenu.tsx', import.meta.url),
  'utf8',
);
const newDocumentActions = readFileSync(
  new URL('../src/components/NewDocumentActions.tsx', import.meta.url),
  'utf8',
);
const publicationProfile = readFileSync(
  new URL('../src/components/PublicationProfilePanel.tsx', import.meta.url),
  'utf8',
);
const studioShellStyles = readFileSync(
  new URL('../src/styles/studio-shell.css', import.meta.url),
  'utf8',
);
const academicShellStyles = readFileSync(
  new URL('../src/styles/academic-shell.css', import.meta.url),
  'utf8',
);
const citationSystemStyles = readFileSync(
  new URL('../src/styles/citation-system.css', import.meta.url),
  'utf8',
);
const cslRenderingStyles = readFileSync(
  new URL('../src/styles/csl-rendering.css', import.meta.url),
  'utf8',
);

test('the manuscript menu cannot mount the publication editor', () => {
  assert.doesNotMatch(studioMenu, /publication-editor|PublicationWorkspaceEntry|PublicationStyleEditor/);
  assert.doesNotMatch(publicationProfile, /<PublicationStyleEditor/);
});

test('Studio navigation collapses without leaving the active workspace and Home is explicit', () => {
  assert.match(studioMenu, /const \[navigationOpen, setNavigationOpen\] = useState\(!directOpen\)/);
  assert.match(studioMenu, /useState<StudioMenuView \| null>\(initialView \?\? null\)/);
  assert.match(studioMenu, /externalContentActive = false/);
  assert.match(studioMenu, /const hasActiveContent = activeView !== null \|\| externalContentActive/);
  assert.match(studioMenu, /studio-menu-drawer--navigation-only/);
  assert.match(studioMenu, /hidden=\{!navigationOpen\}/);
  assert.match(studioMenu, /aria-expanded=\{navigationOpen\}/);
  assert.match(studioMenu, /setNavigationOpen\(false\)/);
  assert.match(studioMenu, /data-home-navigation="true"/);
  assert.match(studioMenu, /supplementalCopy\.home/);
  assert.match(studioMenu, /if \(event\.key !== 'Escape'\) return;[\s\S]*setNavigationOpen\(false\)/);
  assert.doesNotMatch(studioMenu, /onClick=\{onClose\}><X/);
  assert.match(studioShellStyles, /\.studio-menu-navigation\[hidden\] \{\s*display: none/);
  assert.match(studioShellStyles, /\.studio-menu-body\.studio-menu-body--navigation-collapsed \{\s*grid-template-columns: minmax\(0, 1fr\)/);
});

test('mobile manuscript menu keeps section grids in normal vertical flow', () => {
  assert.match(
    studioShellStyles,
    /@media \(max-width: 760px\)[\s\S]*\.studio-menu-body \{[\s\S]*position: relative;[\s\S]*display: block;[\s\S]*overflow: hidden;/,
  );
  assert.match(
    studioShellStyles,
    /@media \(max-width: 760px\)[\s\S]*\.studio-menu-navigation \{[\s\S]*position: absolute;[\s\S]*inset: 0;[\s\S]*z-index: 120;[\s\S]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);[\s\S]*overflow-x: hidden;[\s\S]*overflow-y: auto;/,
  );
  assert.match(
    academicShellStyles,
    /@media \(max-width: 760px\)[\s\S]*\.studio-menu-navigation \{[\s\S]*display: flex;[\s\S]*flex-direction: column;[\s\S]*overflow-x: hidden;[\s\S]*overflow-y: auto;/,
  );
  assert.match(
    academicShellStyles,
    /@media \(max-width: 760px\)[\s\S]*\.studio-menu-nav-group \{[\s\S]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/,
  );
  assert.match(
    studioShellStyles,
    /\.studio-menu-body--navigation-open > \.studio-menu-content \{\s*display: none;/,
  );
  assert.doesNotMatch(
    studioShellStyles,
    /@media \(max-width: 760px\)[\s\S]*\.studio-menu-navigation \{[\s\S]*overflow-x: auto;/,
  );
  assert.match(
    studioShellStyles,
    /@media \(max-width: 760px\)[\s\S]*\.studio-menu-navigation \{[\s\S]*touch-action: pan-y;/,
  );
  assert.match(
    studioShellStyles,
    /\.studio-menu-content \{[\s\S]*max-width: 100%;[\s\S]*overflow-x: hidden;/,
  );
  assert.match(
    studioShellStyles,
    /@media \(max-width: 760px\)[\s\S]*padding: \.85rem \.85rem calc\(1\.25rem \+ env\(safe-area-inset-bottom\)\)/,
  );
  assert.match(
    citationSystemStyles,
    /@media \(max-width: 720px\)[\s\S]*\.omi-reference-item-actions \{[\s\S]*flex-wrap: wrap;[\s\S]*\.omi-reference-item-actions > \.studio-menu-primary-action,[\s\S]*width: 100%;/,
  );
  assert.match(
    cslRenderingStyles,
    /\.omi-csl-style-panel \{[\s\S]*max-width: 100%;[\s\S]*min-width: 0;/,
  );
  assert.match(
    cslRenderingStyles,
    /\.omi-csl-style-panel input,[\s\S]*\.omi-csl-style-panel select \{[\s\S]*max-width: 100%;[\s\S]*min-width: 0;/,
  );
});

test('publication settings use a Word-like top ribbon instead of a permanent sidebar', () => {
  assert.match(styleEditor, /const \[openPanel, setOpenPanel\]/);
  assert.match(styleEditor, /className="publication-style-ribbon"/);
  assert.match(styleEditor, /panelId="styles"/);
  assert.match(styleEditor, /panelId="page"/);
  assert.match(styleEditor, /panelId="margins"/);
  assert.match(styleEditor, /panelId="typography"/);
  assert.match(styleEditor, /active=\{body\.alignment === 'justify'\}/);
  assert.match(styleEditor, /aria-pressed=\{active\}/);
  assert.doesNotMatch(styleEditor, /<aside className="publication-style-controls"/);
  assert.match(editorStyles, /\.publication-style-ribbon-panel \{[\s\S]*position: absolute/);
  assert.match(editorStyles, /\.publication-style-editor-layout \{[\s\S]*grid-template-columns: minmax\(0, 1fr\)/);
});

test('paragraph style editor exposes the complete InDesign-compatible category set', () => {
  assert.match(styleEditor, /<InDesignParagraphStyleSettings/);
  for (const category of [
    'general',
    'basic',
    'advanced',
    'indents',
    'tabs',
    'rules',
    'border',
    'shading',
    'keep',
    'hyphenation',
    'justification',
    'columns',
    'nested',
    'grep',
    'bullets',
    'color',
    'opentype',
    'underline',
    'strikethrough',
    'export',
  ]) {
    assert.match(inDesignParagraphStyles, new RegExp("id: '" + category + "'"));
  }
  assert.match(inDesignParagraphStyles, /paragraphStyleWouldCreateCycle/);
  assert.match(inDesignParagraphStyles, /onSetProperty\('tabStops'/);
  assert.match(inDesignParagraphStyles, /onSetProperty\('grepStyles'/);
  assert.match(inDesignParagraphStyles, /onSetProperty\('openType'/);
  assert.match(inDesignParagraphStyles, /onSetProperty\('exportTagging'/);
  assert.match(inDesignParagraphStyles, /baselineGridAlignment/);
  assert.match(inDesignParagraphStyles, /decimalCharacter/);
  assert.match(inDesignParagraphStyles, /gapOverprint/);
  assert.match(inDesignParagraphStyles, /keepInFrame/);
  assert.match(inDesignParagraphStyles, /CornerFields/);
  assert.match(inDesignParagraphStyles, /OffsetFields/);
  assert.match(inDesignParagraphStyles, /alignLeftEdge/);
  assert.match(inDesignParagraphStyles, /scaleForDescenders/);
  assert.match(inDesignParagraphStyles, /restartAfterLevel/);
  assert.match(inDesignParagraphStyles, /miterLimit/);
  assert.match(inDesignParagraphStyles, /figureStyle/);
  assert.match(inDesignParagraphStyles, /positionalForm/);
  assert.match(inDesignParagraphStyles, /emitTag/);
  assert.match(editorStyles, /\.indesign-paragraph-style-settings \{[\s\S]*grid-template-columns:/);
  assert.match(editorStyles, /@media \(max-width: 900px\)[\s\S]*\.indesign-paragraph-style-settings \{[\s\S]*grid-template-columns: 1fr/);
});

test('InDesign paragraph style rendering covers extended native and approximate properties', () => {
  assert.match(exportRenderer, /keepWithPrevious/);
  assert.match(exportRenderer, /::first-letter/);
  assert.match(exportRenderer, /spaceBetweenSameStyle/);
  assert.match(exportRenderer, /font-variant-position: super/);
  assert.match(exportRenderer, /-webkit-text-stroke-width/);
  assert.match(exportRenderer, /text-decoration-style/);
  assert.match(exportRenderer, /box-decoration-break: clone/);
  assert.match(exportRenderer, /font-variant-numeric/);
  assert.match(exportRenderer, /lining-nums proportional-nums/);
  assert.match(exportRenderer, /oldstyle-nums tabular-nums/);
});

test('live publication editor switches between print and semantic HTML5 visual editing', () => {
  assert.match(styleEditor, /useState<PublicationDocumentViewMode>\(\s*'print'/);
  assert.match(styleEditor, /documentViewMode === 'print'/);
  assert.match(styleEditor, /viewMode=\{documentViewMode\}/);
  assert.match(styleEditor, /onViewModeChange=\{changeDocumentViewMode\}/);
  assert.match(documentCanvas, /export type PublicationDocumentViewMode = 'print' \| 'html'/);
  assert.match(documentCanvas, /className="publication-document-view-switch"/);
  assert.match(documentCanvas, /data-publication-view=\{viewMode\}/);
  assert.match(documentCanvas, /<PublicationHtmlSectionsEditor/);
  assert.match(documentCanvas, /proofingMode="publication"/);
  assert.match(htmlSectionsEditor, /proofingMode="editor"/);
  assert.match(htmlSectionsEditor, /projectContinuousManuscriptDocument/);
  assert.match(documentCanvas, /viewMode === 'html' && semanticNotes\.length/);
  assert.match(documentCanvas, /window\.addEventListener\(EDITOR_ZOOM_EVENT, handleEditorZoom\)/);
  assert.match(documentCanvas, /printLayoutScale \* editorZoomScale\(editorZoomPercent\)/);
  assert.match(editorStyles, /\.publication-document-paper--html \{[\s\S]*width: min\(100%, 56rem\)/);
  assert.match(editorStyles, /\.publication-document-paper--html \{[\s\S]*zoom: var\(--omi-editor-zoom, 1\)/);
  assert.match(editorStyles, /\.publication-document-content--html \{[\s\S]*position: relative/);
  assert.match(editorStyles, /\.publication-html-section-editor \.omi-continuous-tiptap-editor \{[\s\S]*column-count: var\(--omi-section-columns, 1\)/);
  assert.match(editorStyles, /\.publication-document-view-switch button\[aria-pressed='true'\]/);
});

test('publication editor has no generic word processor mode', () => {
  assert.doesNotMatch(styleEditor, /simpleMode|simple-word-processor/);
  assert.doesNotMatch(documentCanvas, /simpleMode|simple-word-processor/);
  assert.doesNotMatch(htmlSectionsEditor, /simpleMode|word-processing/);
  assert.doesNotMatch(studioMenu, /simple-editor|simpleWordProcessor/);
  assert.doesNotMatch(newDocumentActions, /simpleTextDocument|createSimpleTextDocument|editorMode/);
  assert.doesNotMatch(newDocumentActions, /EuroOffice|euroOffice|OfficeArchive|requestPlainDocumentWorkspace/);
  assert.match(newDocumentActions, /createAndOpenBlankOmiDocument/);
});

test('font families come from a dropdown with permission-gated system discovery', () => {
  assert.match(styleEditor, /<FontFamilySelect/);
  assert.match(styleEditor, /<SystemFontCatalogControls/);
  assert.match(styleEditor, /queryInstalledSystemFonts/);
  assert.match(styleEditor, /copy\.loadSystemFonts/);
  assert.match(styleEditor, /publication-font-option-sample/);
  assert.match(styleEditor, /sampleText=\{copy\.fontSample\}/);
  assert.match(styleEditor, /type="search"/);
  assert.match(systemFonts, /queryLocalFonts/);
  assert.match(systemFonts, /supportsLocalFontAccess/);
  assert.doesNotMatch(
    styleEditor,
    /<input value=\{style\.fonts\.body\.family\}/,
  );
  assert.doesNotMatch(
    styleEditor,
    /<input value=\{resolvedParagraphStyle\.fontFamily\}/,
  );
});

test('InDesign-like font faces infer weight and italic combinations', () => {
  assert.deepEqual(inferSystemFontFaceStyle('Thin'), { weight: 100, fontStyle: 'normal' });
  assert.deepEqual(inferSystemFontFaceStyle('ExtraLight Italic'), { weight: 200, fontStyle: 'italic' });
  assert.deepEqual(inferSystemFontFaceStyle('Demi Bold Oblique'), { weight: 600, fontStyle: 'italic' });
  assert.deepEqual(inferSystemFontFaceStyle('Ultra-Bold'), { weight: 800, fontStyle: 'normal' });
  assert.deepEqual(inferSystemFontFaceStyle('Heavy Kursiv'), { weight: 900, fontStyle: 'italic' });

  const fallback = fallbackSystemFontFamilies(['Publisher Serif']);
  const publisher = fallback.find((family) => family.family === 'Publisher Serif');
  assert.ok(publisher);
  assert.ok(publisher.faces.some((face) => face.style === 'Light Italic'));
  assert.ok(publisher.faces.some((face) => face.style === 'Semi Bold'));
  assert.ok(publisher.faces.some((face) => face.style === 'Black Italic'));
});

test('system font catalog groups actual faces and keeps the closest valid face', () => {
  const catalog = groupSystemFontFaces([
    { family: 'Example Serif', fullName: 'Example Serif Regular', style: 'Regular' },
    { family: 'Example Serif', fullName: 'Example Serif Medium', style: 'Medium' },
    { family: 'Example Serif', fullName: 'Example Serif Semibold Italic', style: 'Semibold Italic' },
    { family: 'Example Serif', fullName: 'Example Serif Bold', style: 'Bold' },
    { family: 'Example Serif', fullName: 'Duplicate Bold', style: 'Bold' },
  ]);

  assert.equal(catalog.length, 1);
  assert.deepEqual(
    catalog[0]?.faces.map((face) => [face.weight, face.fontStyle]),
    [[400, 'normal'], [500, 'normal'], [600, 'italic'], [700, 'normal']],
  );
  assert.equal(
    preferredSystemFontFace(catalog, 'Example Serif', 600, 'italic').style,
    'Semibold Italic',
  );
  assert.equal(
    preferredSystemFontFace(catalog, 'Example Serif', 650, 'normal').style,
    'Bold',
  );
  assert.match(styleEditor, /label=\{copy\.fontVariant\}/);
  assert.doesNotMatch(styleEditor, /<option value="300">300<\/option>/);
  assert.match(editorStyles, /\.publication-font-dropdown-list > button[\s\S]*grid-template-columns/);
  assert.match(editorStyles, /\.publication-font-option-sample[\s\S]*font-size/);
  assert.match(documentCanvas, /fontWeight: body\.fontWeight/);
  assert.match(exportRenderer, /font-weight: \$\{body\.fontWeight\}/);
});

test('author given and family names have independent publication typography', () => {
  assert.match(styleEditor, /style\.styles\.authorGivenName/);
  assert.match(styleEditor, /style\.styles\.authorFamilyName/);
  assert.match(styleEditor, /authorGivenName', 'fontVariantCaps'/);
  assert.match(styleEditor, /authorFamilyName', 'fontVariantCaps'/);
  assert.match(styleEditor, /authorGivenName', 'textTransform'/);
  assert.match(styleEditor, /authorFamilyName', 'textTransform'/);
  assert.match(documentCanvas, /publication-document-author-given-name/);
  assert.match(documentCanvas, /publication-document-author-family-name/);
  assert.match(editorStyles, /--omi-publication-author-given-weight/);
  assert.match(editorStyles, /--omi-publication-author-family-weight/);
  assert.match(exportRenderer, /\.article-front \.author-given-name/);
  assert.match(exportRenderer, /\.article-front \.author-family-name/);
});

test('publication view edits the complete structured manuscript instead of a sample paragraph', () => {
  assert.match(styleEditor, /<PublicationDocumentCanvas[\s\S]*style=\{style\}/);
  assert.match(documentCanvas, /buildContinuousManuscriptDocument\([\s\S]*manuscript\.sections/);
  assert.match(documentCanvas, /const projected = projectContinuousManuscriptDocument\(parsed, currentSections, \{\s*textContentCache: snapshot \? projectionCache : undefined,/);
  assert.match(documentCanvas, /stageContinuousDocumentChange\(projected\)/);
  assert.match(documentCanvas, /const \[projectionCache\] = useState\(\(\) => createTextProjectionCache<JSONContent>\(\)\);/);
  assert.match(documentCanvas, /stageContinuousDocumentChange/);
  assert.match(documentCanvas, /<BlockEditor[\s\S]*continuous/);
  assert.match(documentCanvas, /const setAbstract = useStudioStore/);
});

test('print-page controls cover trim size, binding, bleed and pagination', () => {
  assert.match(styleEditor, /156 × 224 mm/);
  assert.match(styleEditor, /setPage\('gutter'/);
  assert.match(styleEditor, /setPage\('bleed'/);
  assert.match(styleEditor, /setPage\('cropMarks'/);
  assert.match(styleEditor, /setPage\('pageNumberStart'/);
  assert.match(styleEditor, /setPage\('mirroredMargins'/);
  assert.match(documentCanvas, /publication-document-running-header/);
  assert.match(documentCanvas, /publication-document-page-guide--crop-marks/);
  assert.match(documentCanvas, /publication-document-page-guide--bleed/);
});

test('the same print-page values feed generated export CSS', async () => {
  const { withPrintRunningHeader, clonePublicationStyleTemplate, clonePublicationPublisherTemplate } = await import('../src/services/publicationStyleExport.ts');
  const output = withPrintRunningHeader('<html><head></head></html>', createTestManuscript(), clonePublicationStyleTemplate(), clonePublicationPublisherTemplate());
  assert.match(exportRenderer, /const gutter = nonNegative\(style\.page\.gutter/);
  assert.match(exportRenderer, /const bleed = nonNegative\(style\.page\.bleed/);
  assert.match(exportRenderer, /cropMarks \? 'marks: crop;'/);
  assert.match(exportRenderer, /margin-left: \$\{innerMargin\}mm/);
  assert.match(exportRenderer, /counter-reset: page/);
  assert.match(output, /@page:left \{[\s\S]*@top-left \{ content:/);
  assert.match(output, /@page:right \{[\s\S]*@top-right \{ content:/);
  assert.match(output, /@page:first \{[\s\S]*content: none/);
  assert.match(exportRenderer, /runningHeaderCssContent/);
});

test('publication workspace remains usable on narrow screens', () => {
  assert.match(editorStyles, /\.publication-style-ribbon-actions \{[\s\S]*overflow-x: auto/);
  assert.match(editorStyles, /@media \(max-width: 560px\)[\s\S]*\.publication-style-ribbon-menu-button > span/);
  assert.match(editorStyles, /@media \(max-width: 560px\)[\s\S]*max-height: calc\(100dvh - 9rem\)/);
  assert.match(editorStyles, /\.publication-style-ribbon-panel \{[\s\S]*overflow: auto/);
});

test('screen pagination presents separate Word-like sheets without storing page breaks', () => {
  const layout = paginatePublicationBlocks(
    [
      { top: 0, height: 60 },
      { top: 60, height: 50 },
      { top: 110, height: 20 },
    ],
    100,
    50,
  );

  assert.equal(layout.pageCount, 2);
  assert.deepEqual(layout.placements, [
    { pageIndex: 0, translateY: 0 },
    { pageIndex: 1, translateY: 90 },
    { pageIndex: 1, translateY: 90 },
  ]);
  assert.match(documentCanvas, /paginator\.paginate/);
  assert.match(documentCanvas, /<PublicationSectionRuler/);
  assert.match(sectionRuler, /publication-document-ruler/);
  assert.match(sectionRuler, /stageSectionLayoutChange/);
  assert.match(editorStyles, /\.publication-document-page-guide[\s\S]*background: #fff/);
  assert.match(editorStyles, /\.publication-document-page-guide[\s\S]*box-shadow:/);
});

test('screen pagination keeps a heading with the following text block', () => {
  const layout = paginatePublicationBlocks(
    [
      { top: 75, height: 10, keepWithNext: true },
      { top: 85, height: 30 },
    ],
    100,
    50,
  );

  assert.deepEqual(layout.placements, [
    { pageIndex: 1, translateY: 75 },
    { pageIndex: 1, translateY: 75 },
  ]);
});

test('a heading keeps only the opening line, not the entire following paragraph', () => {
  const layout = paginatePublicationBlocks(
    [
      { top: 75, height: 10, keepWithNext: true },
      {
        top: 85,
        height: 40,
        leadingHeight: 10,
        splittable: true,
        lines: [
          { textOffset: 0, top: 0, height: 10 },
          { textOffset: 8, top: 10, height: 10 },
          { textOffset: 16, top: 20, height: 10 },
          { textOffset: 24, top: 30, height: 10 },
        ],
      },
    ],
    100,
    50,
  );

  assert.equal(layout.placements[0]?.pageIndex, 0);
  assert.equal(layout.placements[1]?.pageIndex, 0);
  assert.deepEqual(layout.flowBreaks, [
    { pageIndex: 1, blockIndex: 1, textOffset: 8, height: 55 },
  ]);
});

test('normal paragraphs continue line by line instead of moving as one block', () => {
  const layout = paginatePublicationBlocks(
    [
      {
        top: 60,
        height: 60,
        splittable: true,
        lines: [
          { textOffset: 0, top: 0, height: 20 },
          { textOffset: 10, top: 20, height: 20 },
          { textOffset: 20, top: 40, height: 20 },
        ],
      },
      { top: 120, height: 20 },
    ],
    100,
    50,
  );

  assert.deepEqual(layout.placements, [
    { pageIndex: 0, translateY: 0 },
    { pageIndex: 1, translateY: 0 },
  ]);
  assert.deepEqual(layout.flowBreaks, [
    { pageIndex: 1, blockIndex: 0, textOffset: 20, height: 50 },
  ]);
  assert.equal(layout.pageCount, 2);
  assert.match(documentCanvas, /measurePublicationLines/);
  assert.match(documentCanvas, /publicationFlowBreaks/);
  assert.match(editorStyles, /\.omi-publication-flow-break \{/);
});

test('a line that would cross the footer resumes at the next page body', () => {
  const layout = paginatePublicationBlocks(
    [
      {
        top: 70,
        height: 60,
        splittable: true,
        lines: [
          { textOffset: 0, top: 0, height: 20 },
          { textOffset: 10, top: 20, height: 20 },
          { textOffset: 20, top: 40, height: 20 },
        ],
      },
      { top: 130, height: 10 },
    ],
    100,
    50,
  );

  assert.deepEqual(layout.flowBreaks, [
    { pageIndex: 1, blockIndex: 0, textOffset: 10, height: 60 },
  ]);
  assert.deepEqual(layout.placements, [
    { pageIndex: 0, translateY: 0 },
    { pageIndex: 1, translateY: 0 },
  ]);
});

test('an explicit keep-together rule still moves a complete paragraph', () => {
  const layout = paginatePublicationBlocks(
    [{
      top: 70,
      height: 60,
      splittable: true,
      keepTogether: true,
      lines: [
        { textOffset: 0, top: 0, height: 20 },
        { textOffset: 10, top: 20, height: 20 },
        { textOffset: 20, top: 40, height: 20 },
      ],
    }],
    100,
    50,
  );

  assert.deepEqual(layout.placements, [{ pageIndex: 1, translateY: 80 }]);
  assert.deepEqual(layout.flowBreaks, []);
});

test('InDesign-like paragraph styles inherit, assign, and feed print CSS', () => {
  const collection: PublicationParagraphStyleCollection = {
    defaultStyleId: 'body',
    items: [
      { id: 'body', name: 'Body', basedOnId: null, nextStyleId: 'body', properties: {} },
      { id: 'first-paragraph', name: 'First', basedOnId: 'body', nextStyleId: 'body', properties: { firstLineIndent: 0 } },
    ],
  };
  const defaults: ResolvedPublicationParagraphStyle = {
    fontFamily: 'EB Garamond', fontSize: 10.5, lineHeight: 12.5,
    fontWeight: 400, fontStyle: 'normal', alignment: 'justify',
    firstLineIndent: 5, leftIndent: 0, rightIndent: 0,
    spaceBefore: 0, spaceAfter: 0, hyphenation: true,
    keepTogether: false, keepWithNext: false, widows: 2, orphans: 2,
  };
  const firstParagraph = resolvePublicationParagraphStyle(
    collection,
    'first-paragraph',
    defaults,
  );

  assert.equal(firstParagraph.firstLineIndent, 0);
  assert.equal(firstParagraph.fontSize, defaults.fontSize);
  assert.equal(firstParagraph.keepTogether, false);
  assert.match(exportRenderer, /buildPublicationParagraphStyleRules/);
  assert.match(exportRenderer, /data-omi-paragraph-style-id/);
  assert.match(exportRenderer, /text-block:not\(\[data-omi-paragraph-style-id\]\)/);
  assert.match(styleEditor, /panelId="paragraphStyles"/);
  assert.match(inDesignParagraphStyles, /paragraphStyleWouldCreateCycle/);
  assert.match(styleEditor, /setBlockParagraphStyle/);
  assert.match(inDesignParagraphStyles, /copy\.basedOn/);
  assert.match(inDesignParagraphStyles, /copy\.nextStyle/);
  assert.match(documentCanvas, /:not\(\[data-paragraph-style-id\]\)/);
});

test('publication style list applies an assignable style and HTML reports the active paragraph', () => {
  assert.match(styleEditor, /onClick=\{\(\) => \{\s*setActiveParagraphStyleId\(definition\.id\);\s*if \(paragraphStyleAssignable[^\n]+\) \{\s*assignParagraphStyle\(definition\.id\);/);
  assert.match(styleEditor, /setBlockParagraphStyle\(selectedParagraphBlock\.id, storedStyleId\)/);
  assert.match(documentCanvas, /<PublicationHtmlSectionsEditor[\s\S]*?onProofingSelection=\{onProofingSelection\}/);
  assert.match(htmlSectionsEditor, /onProofingSelection=\{onProofingSelection\}\s+reportProofingSelectionOnlyWhenFocused/);
  const blockEditorSource = readFileSync(new URL('../src/components/BlockEditor.tsx', import.meta.url), 'utf8');
  assert.match(blockEditorSource, /reportSelectionOnlyWhenFocused = reportProofingSelectionOnlyWhenFocused \|\| Boolean\(shareDocumentSurface && sharedStudyRootSectionId\)/);
  assert.match(blockEditorSource, /!reportSelectionOnlyWhenFocused \|\| editor\.isFocused/);
});

test('print hyphenation selects lazy language modules from BCP 47 tags', () => {
  assert.equal(resolvePrintHyphenationModule('hu-HU'), 'hu');
  assert.equal(resolvePrintHyphenationModule('en-GB'), 'en-gb');
  assert.equal(resolvePrintHyphenationModule('de-CH'), 'de');
  assert.equal(resolvePrintHyphenationModule('sr-Latn'), 'sh-latn');
  assert.equal(resolvePrintHyphenationModule('zh-Hant'), null);
  assert.equal(resolvePrintHyphenationModule('und'), null);
  assert.match(hyphenationRenderer, /const MODULE_LOADERS = \{/);
  assert.match(hyphenationRenderer, /element\.closest\('\[lang\]'\)/);
});

test('Hungarian print module adds discretionary breaks without changing source text', async () => {
  const source = 'megszentségteleníthetetlenségeskedéseitekért';
  const hyphenated = await hyphenatePrintText(source, 'hu-HU');

  assert.match(hyphenated, /\u00ad/);
  assert.equal(hyphenated.replaceAll('\u00ad', ''), source);
  assert.equal(await hyphenatePrintText(source, 'und'), source);
});

test('print hyphenation is optional and stays outside canonical manuscript state', () => {
  assert.match(styleEditor, /checked=\{body\.hyphenation\}/);
  assert.match(styleEditor, /setStyleValue\('body', 'hyphenation'/);
  assert.match(documentCanvas, /lang=\{manuscript\.locale\}/);
  assert.match(editorStyles, /--omi-publication-hyphens/);
  assert.match(exportRenderer, /target === 'print' && publicationHyphenationEnabled\(style\)/);
  assert.match(exportRenderer, /await hyphenatePrintHtml\(html, manuscript\.locale, /);
  assert.match(exportRenderer, /\[data-omi-hyphenation-module\][\s\S]*hyphens: manual/);
});

test('print hyphenation parses only renderer-owned HTML before imported style data is embedded', () => {
  const hyphenation = exportRenderer.indexOf('html = await hyphenatePrintHtml(html, manuscript.locale,');
  const styleEmbedding = exportRenderer.indexOf('html = withPublicationStyleCss(html, style, target)');

  assert.ok(hyphenation >= 0);
  assert.ok(styleEmbedding > hyphenation);
});

test('publication CSS safely encodes imported values inside style elements', () => {
  const payload = '</style><script>globalThis.compromised = true</script>';
  const result = cssStringLiteral(payload);

  assert.doesNotMatch(result, /<script\b/i);
  assert.doesNotMatch(result, /<\/style><script/i);
  assert.match(result, /\\3c \/style\\3e \\3c script\\3e /);
  assert.match(exportRenderer, /cssFontFamily[\s\S]*cssStringLiteral\(family\)/);
  assert.match(exportRenderer, /cssContentString[\s\S]*return cssStringLiteral\(value\)/);
});

test('footnotes reserve space and travel with the reference line across a split paragraph', () => {
  const layout = paginatePublicationBlocks([{
    top: 0, height: 100, splittable: true,
    lines: Array.from({ length: 10 }, (_, index) => ({
      top: index * 10, height: 10, textOffset: index * 8,
      noteIds: index === 7 ? ['note-1'] : [],
    })),
  }, { top: 100, height: 10 }], 100, 40, {
    heights: new Map([['note-1', 30]]), lineHeight: 10, separatorHeight: 10,
  });
  assert.equal(layout.pageCount, 2);
  assert.deepEqual(layout.pageNotes?.[1], [{ id: 'note-1', offset: 0, height: 30 }]);
  assert.deepEqual(layout.flowBreaks, [{ pageIndex: 1, blockIndex: 0, textOffset: 56, height: 70 }]);
  // The inline spacer already shifts the next block: do not shift it twice.
  assert.deepEqual(layout.placements[1], { pageIndex: 1, translateY: 0 });
});

test('multiple notes retain their reference order and repeated anchors do not duplicate notes', () => {
  const layout = paginatePublicationBlocks([
    { top: 0, height: 10, noteIds: ['b', 'a'] },
    { top: 10, height: 10, noteIds: ['a'] },
    { top: 20, height: 10, forcePageBreakBefore: true, noteIds: ['c'] },
  ], 100, 40, {
    heights: new Map([['a', 10], ['b', 10], ['c', 10]]), lineHeight: 10, separatorHeight: 10,
  });
  assert.deepEqual(layout.pageNotes?.map((notes) => notes.map((note) => note.id)), [['b', 'a'], ['c']]);
  assert.equal(layout.placements[2]?.pageIndex, 1);
});

test('long footnotes continue in complete lines without dropping any content', () => {
  const layout = paginatePublicationBlocks([{ top: 0, height: 10, noteIds: ['long'] }], 100, 40, {
    heights: new Map([['long', 130]]), lineHeight: 10, separatorHeight: 10,
  });
  assert.equal(layout.pageCount, 4);
  assert.deepEqual(layout.pageNotes?.flat(), [
    { id: 'long', offset: 0, height: 40 },
    { id: 'long', offset: 40, height: 40 },
    { id: 'long', offset: 80, height: 40 },
    { id: 'long', offset: 120, height: 10 },
  ]);
});

test('note style can keep a footnote together by moving its reference to the next page', () => {
  const blocks = [
    { top: 0, height: 10, noteIds: ['first'] },
    { top: 10, height: 10, noteIds: ['second'] },
  ];
  const base = {
    heights: new Map([['first', 30], ['second', 30]]),
    lineHeight: 10,
    separatorHeight: 10,
  };
  // Exercise both the simple and variable page-master pagination paths.
  const layouts = [undefined, (index: number) => ({ bodyHeight: 100, bodyTop: index * 140 })];
  for (const metrics of layouts) {
    const continued = paginatePublicationBlocks(blocks, 100, 40, { ...base, allowPageContinuation: true }, metrics);
    assert.deepEqual(continued.pageNotes?.[0]?.map((fragment) => fragment.id), ['first', 'second']);
    assert.equal(continued.pageNotes?.[0]?.[1]?.height, 10);
    assert.equal(continued.pageNotes?.[1]?.[0]?.offset, 10);

    const kept = paginatePublicationBlocks(blocks, 100, 40, { ...base, allowPageContinuation: false }, metrics);
    assert.equal(kept.placements[1]?.pageIndex, 1);
    assert.deepEqual(kept.pageNotes?.[0], [{ id: 'first', offset: 0, height: 30 }]);
    assert.deepEqual(kept.pageNotes?.[1], [{ id: 'second', offset: 0, height: 30 }]);
  }
});

test('a note too long for a page still continues without truncation when keep-together is set', () => {
  const base = { heights: new Map([['long', 130]]), lineHeight: 10, separatorHeight: 10, allowPageContinuation: false };
  for (const metrics of [undefined, (index: number) => ({ bodyHeight: 100, bodyTop: index * 140 })]) {
    const result = paginatePublicationBlocks([{ top: 0, height: 10, noteIds: ['long'] }], 100, 40, base, metrics);
    assert.equal(result.pageCount, 4);
    assert.equal(result.pageNotes?.flat().reduce((height, note) => height + note.height, 0), 130);
    assert.deepEqual(result.pageNotes?.flat().map((note) => note.offset), [0, 40, 80, 120]);
  }
});

test('note continuation preference is exposed in the style editor and passed to the paged PDF exporter', () => {
  assert.match(inDesignParagraphStyles, /footnoteStyle=\{definition\.role === 'note'\}/);
  assert.match(inDesignParagraphStyles, /onSetProperty\('footnoteContinueOnNextPage'/);
  assert.match(documentCanvas, /allowPageContinuation: noteStyle\.footnoteContinueOnNextPage !== false/);
  assert.match(exportRenderer, /\.omi-page-footnote \{ break-inside: avoid-page; page-break-inside: avoid; \}/);
});

test('a heading follows its first text line when that line introduces a footnote', () => {
  const layout = paginatePublicationBlocks([
    { top: 0, height: 50 },
    { top: 50, height: 10, keepWithNext: true },
    { top: 60, height: 10, noteIds: ['note'] },
  ], 100, 40, { heights: new Map([['note', 30]]), lineHeight: 10, separatorHeight: 10 });
  assert.equal(layout.placements[1]?.pageIndex, 1);
  assert.equal(layout.placements[2]?.pageIndex, 1);
  assert.equal(layout.pageNotes?.[1]?.[0]?.id, 'note');
});

test('a new reference waits for a page with room to start its note beside a carried note', () => {
  const layout = paginatePublicationBlocks([
    { top: 0, height: 10, noteIds: ['long'] },
    { top: 10, height: 10, noteIds: ['next'] },
  ], 100, 40, {
    heights: new Map([['long', 80], ['next', 10]]), lineHeight: 10, separatorHeight: 10,
  });
  assert.equal(layout.placements[1]?.pageIndex, 2);
  assert.deepEqual(layout.pageNotes?.[2], [{ id: 'next', offset: 0, height: 10 }]);
});


test('publication icon rail docks thumbnails, retains panels until toggled and allows resizing', () => {
  assert.match(styleEditor, /panelId="thumbnails"/);
  assert.match(styleEditor, /toggleSidebarPanel\('thumbnails'\)/);
  assert.match(styleEditor, /current === panel \? null : panel/);
  assert.doesNotMatch(styleEditor.slice(styleEditor.indexOf('if (!openPanel) return;'), styleEditor.indexOf('function patchStyle')), /addEventListener\('pointerdown'/);
  assert.match(styleEditor, /publication-style-side-resizer/);
  assert.match(styleEditor, /onPointerMove=\{\(event\) =>/);
  assert.match(styleEditor, /showRuler=\{rulerVisible\}/);
  assert.match(documentCanvas, /createPortal\(pageNavigator, pageNavigatorTarget\)/);
  assert.match(documentCanvas, /!previewOnly && !presentation && showRuler \? <PublicationSectionRuler/);
  assert.match(editorStyles, /publication-page-thumbnails \{[\s\S]*?flex-direction: column/);
});


test('publication editor view settings are local and provide fast or outlines-only graphics', () => {
  assert.match(viewOptionsModule, /graphicsMode: 'simplified'/);
  assert.match(viewOptionsModule, /createContext<PublicationGraphicsMode>\('full'\)/);
  assert.match(viewOptionsModule, /window\.localStorage\.setItem\(PUBLICATION_VIEW_OPTIONS_KEY/);
  assert.match(styleEditor, /PublicationGraphicsContext\.Provider value=\{presentation \? 'screen' : previewOnly \? 'full' : viewOptions\.graphicsMode\}/);
  assert.match(styleEditor, /panelId="view"/);
  assert.match(styleEditor, /'full', 'simplified', 'outlines'/);
  assert.match(visualBlockEditor, /\(graphicsMode === 'simplified' \|\| graphicsMode === 'outlines'\) && visual\.kind !== 'table'/);
  assert.match(visualBlockEditor, /lightweight \/>/);
  assert.match(visualBlockEditor, /omi-visual-block--lightweight/);
  assert.match(frameEditor, /<VisualBlockEditor/);
  assert.match(editorStyles, /\.omi-visual-block--outlines/);
});

test('publication ruler controls local editing aids without adding them to exports', () => {
  assert.match(sectionRuler, /onDisplayOptionChange\('nonPrintingMarks'/);
  assert.match(sectionRuler, /onDisplayOptionChange\('showMarginBoundaries'/);
  assert.match(sectionRuler, /onDisplayOptionChange\('showAlignmentGuides'/);
  assert.match(documentCanvas, /displayOptions\?\.showMarginBoundaries/);
  assert.match(documentCanvas, /displayOptions\?\.showAlignmentGuides/);
  assert.match(frameEditor, /showMarginBoundaries = false, showAlignmentGuides = false/);
  assert.match(nonPrintingMarks, /NON_PRINTING_MARKS_EVENT/);
  assert.match(zoomControl, /window\.addEventListener\(NON_PRINTING_MARKS_EVENT, sync\)/);
  assert.match(editorStyles, /@media print \{[\s\S]*\.publication-document-margin-boundary/);
});

test('fullscreen presentation uses screen graphics and disables manuscript edits', () => {
  assert.match(styleEditor, /requestFullscreen\(\)/);
  assert.match(styleEditor, /exitFullscreen\(\)/);
  assert.match(styleEditor, /className="publication-presentation-exit"/);
  assert.match(documentCanvas, /<PublicationPreviewContext\.Provider value=\{previewOnly \|\| presentation\}>/);
  assert.equal((documentCanvas.match(/editable=\{active && !previewOnly && !presentation\}/g) ?? []).length, 2);
  assert.match(documentCanvas, /suspendExternalUpdates=\{!active\}/);
  assert.match(styleEditor, /active=\{!matterToolsOpen\}/);
  assert.match(editorStyles, /\.publication-style-editor--presentation/);
});

test('presentation loads screen-sized raster renditions without affecting the print sources', async () => {
  assert.match(viewOptionsModule, /'full' \| 'simplified' \| 'outlines' \| 'screen'/);
  assert.match(styleEditor, /data-graphics-mode=\{presentation \? 'screen' : viewOptions\.graphicsMode\}/);
  assert.match(visualBlockEditor, /screenResolution=\{graphicsMode === 'screen'\}/);
  assert.match(assetBackedImage, /screenImageRendition\(/);
  assert.match(assetBackedImage, /new IntersectionObserver/);
  assert.match(assetBackedImage, /if \(deferScreenImage\) return/);
  assert.match(assetBackedImage, /sourceDimensions\.current/);
  assert.match(assetBackedImage, /decodeEmbeddedRaster\(visual\.src\)/);
  assert.match(assetBackedImage, /loading=\{lightweight \|\| screenResolution/);
  assert.match(frameEditor, /captureFullGraphics \? 'full' : graphicsMode/);
  assert.match(frameEditor, /captureFrameGraphicSnapshots/);
  assert.match(frameEditor, /buildFrameExport\(manuscript, snapshot, graphics\)/);

  assert.equal(screenImageBudget(1920, 1080, 1), 1920);
  assert.equal(screenImageBudget(1920, 1080, 2), 3840);
  assert.equal(screenImageBudget(6000, 4000, 3), 4096);
  assert.deepEqual(screenRenditionSize({ width: 900, height: 500 }, 1920), { width: 900, height: 500 });
  const sized = screenRenditionSize({ width: 8000, height: 4000 }, 1920);
  assert.deepEqual(sized, { width: 1920, height: 960 });
  assert.ok(sized.width * sized.height <= 8_500_000);

  // The decoder keeps original pixel metadata for precise image annotations.
  const png = new Uint8Array(24);
  png.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  png.set([73, 72, 68, 82], 12);
  new DataView(png.buffer).setUint32(16, 400);
  new DataView(png.buffer).setUint32(20, 200);
  const original = await screenImageRendition(png, 'image/png', 640);
  assert.deepEqual(original.originalDimensions, { width: 400, height: 200 });
  assert.equal(original.blob.size, png.length);

  // Vectors stay vectors, even if they have intrinsic dimensions.
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  const vector = await screenImageRendition(svg, 'image/svg+xml', 640, { width: 3000, height: 2000 });
  assert.equal(vector.blob.type, 'image/svg+xml');
  assert.equal(vector.blob.size, svg.length);
});

test('print pagination coalesces different inline glyph boxes into a single full line', () => {
  const lines = coalescePublicationTextLines([
    { top: 2, height: 14, textOffset: 0 },
    { top: 0, height: 10, textOffset: 4 },
    { top: 22, height: 14, textOffset: 8 },
  ], 'First a second', 20);
  assert.equal(lines.length, 2);
  assert.equal(lines[0]!.textOffset, 0);
  assert.equal(lines[1]!.textOffset, 8);
  assert.ok(lines.every((line) => line.height >= 20));
});

test('automatic hyphenation does not produce a bare mid-word page break', () => {
  const lines = coalescePublicationTextLines([
    { top: 0, height: 16, textOffset: 0 },
    { top: 20, height: 16, textOffset: 3 },
    { top: 40, height: 16, textOffset: 6 },
  ], 'révén további', 20);
  assert.deepEqual(lines.map((line) => line.textOffset), [0, 6]);
  assert.ok(lines[0]!.height >= 40 - 2);
  const layout = paginatePublicationBlocks([
    { top: 0, height: 30 },
    { top: 30, height: 60, splittable: true, lines },
  ], 65, 20);
  assert.equal(layout.flowBreaks.some((point) => point.textOffset === 3), false);
});

test('literal hyphens remain legal line boundaries', () => {
  const lines = coalescePublicationTextLines([
    { top: 0, height: 16, textOffset: 0 },
    { top: 20, height: 16, textOffset: 4 },
  ], 'well-known', 20);
  assert.deepEqual(lines.map((line) => line.textOffset), [0, 4]);
});

test('full line geometry leaves space for a footnote at a page boundary', () => {
  const lines = coalescePublicationTextLines([
    { top: 2, height: 12, textOffset: 0 },
    { top: 22, height: 12, textOffset: 6 },
  ], 'First second', 20);
  lines[1]!.noteIds = ['note'];
  const layout = paginatePublicationBlocks([
    { top: 0, height: 40, splittable: true, lines },
  ], 60, 20, { heights: new Map([['note', 20]]), lineHeight: 10, separatorHeight: 5 });
  assert.equal(layout.flowBreaks[0]?.textOffset, 6);
  assert.equal(layout.pageNotes?.[1]?.[0]?.id, 'note');
});

test('live facing-page pagination retains stable block projections and coalesces updates', () => {
  assert.ok(documentCanvas.includes('publicationEditorBlockSelector(child, index)'));
  assert.ok(documentCanvas.includes('element.dataset.blockId'));
  assert.ok(documentCanvas.includes('if (measuring) { pending = true; pendingReason = reason; return; }'));
  assert.ok(documentCanvas.includes('if (queued) return;'));
  assert.match(documentCanvas, /if \(structureChanged\) \{\s*structureVersion \+= 1;\s*worker\?\.cancelPending\(\);\s*updateProvisionalProjection\(\);\s*\}/);
  assert.ok(documentCanvas.includes('const paginationDebounceMs = document.nodeCount'));
  assert.ok(documentCanvas.includes('measuredNotes.delete(measuredNote)'));
  assert.ok(documentCanvas.includes('!(facingPages && uniformProjectionWidth) && !projected && !contentHadProjection'));
  assert.ok(documentCanvas.includes('target.getAttribute(record.attributeName) === record.oldValue'));
  assert.ok(documentCanvas.includes('item.element === measuredFlowElements[index]'));
  assert.ok(documentCanvas.includes("content.dataset.publicationLayoutTrigger = reason"));
});

test('front-matter autosizing does not reschedule pagination on unrelated renders', () => {
  assert.ok(documentCanvas.includes('}, [value, layoutKey, previewOnly]);'));
  assert.ok(documentCanvas.includes('if (nextWidth === width) return;'));
  assert.ok(documentCanvas.includes("target?.closest('.publication-document-front-matter textarea')"));
});

test('incremental fixed-page pagination matches full layout for edits, insertions and deletions', () => {
  const paginator = createIncrementalPublicationPaginator();
  const blocks: PublicationFlowBlock[] = Array.from({ length: 1000 }, (_, index) => ({
    top: index * 24, height: 24,
    splittable: index % 5 !== 0,
    keepWithNext: index % 13 === 0,
    keepTogether: index % 17 === 0,
    forcePageBreakBefore: index % 41 === 0,
    lines: [{ top: 0, height: 12, textOffset: 0 }, { top: 12, height: 12, textOffset: 12 }],
  }));
  const first = paginator.paginate(blocks, 100, 20);
  assert.deepEqual(first, paginatePublicationBlocks(blocks, 100, 20));
  assert.strictEqual(paginator.paginate(structuredClone(blocks), 100, 20), first);
  const changed = blocks.map((block, index) => index === 800 ? { ...block, height: 48 } : index > 800 ? { ...block, top: block.top + 24 } : block);
  const second = paginator.paginate(changed, 100, 20);
  assert.deepEqual(second, paginatePublicationBlocks(changed, 100, 20));
  assert.strictEqual(second.placements[798], first.placements[798]);
  assert.notStrictEqual(second.placements[799], first.placements[799]);
  for (const next of [changed.slice(0, 500), [...changed, { top: 24024, height: 30 }], changed.slice(1), [], blocks]) {
    assert.deepEqual(paginator.paginate(next, 100, 20), paginatePublicationBlocks(next, 100, 20));
  }
  assert.deepEqual(paginator.paginate(blocks, 140, 30), paginatePublicationBlocks(blocks, 140, 30));
  paginator.clear();
  assert.notStrictEqual(paginator.paginate(blocks, 140, 30), first);
});

test('incremental paginator conservatively falls back for footnotes and variable masters', () => {
  const paginator = createIncrementalPublicationPaginator();
  const blocks: PublicationFlowBlock[] = [{ top: 0, height: 20 }, { top: 20, height: 20, noteIds: ['note'] }];
  const notes = { heights: new Map([['note', 100]]), lineHeight: 10, separatorHeight: 5 };
  const metrics = (index: number) => ({ bodyHeight: index % 2 ? 90 : 100, bodyTop: index * 120 });
  assert.deepEqual(paginator.paginate(blocks, 100, 20, notes), paginatePublicationBlocks(blocks, 100, 20, notes));
  assert.deepEqual(paginator.paginate(blocks, 100, 20, notes, metrics), paginatePublicationBlocks(blocks, 100, 20, notes, metrics));
  assert.deepEqual(paginator.paginate(blocks, 100, 20), paginatePublicationBlocks(blocks, 100, 20));
});

test('publication local echo is guarded by manuscript, style, section identity and structure', () => {
  assert.match(documentCanvas, /previous.manuscriptId === manuscriptId/);
  assert.match(documentCanvas, /previous.nextStyles === paragraphStyleNextById/);
  assert.match(documentCanvas, /sectionsShareIdentity\(manuscript.sections, previous.sections\)/);
  assert.match(documentCanvas, /publicationSectionLayoutKey\(currentSections\) === publicationSectionLayoutKey\(projected\)/);
  assert.match(documentCanvas, /content=\{document.content\}/);
  assert.doesNotMatch(documentCanvas, /content=\{JSON.stringify\(document\)\}/);
});


test('mobile device policy separates the presentation workspace from editable desktop layout', async () => {
  const { isPublicationPresentationDevice } = await import('../src/mobile/platform/publicationPresentation.ts');
  assert.equal(isPublicationPresentationDevice('android', '', 0, false), true);
  assert.equal(isPublicationPresentationDevice('ios', '', 0, false), true);
  assert.equal(isPublicationPresentationDevice('web', 'Android', 0, false), true);
  assert.equal(isPublicationPresentationDevice('web', 'Macintosh', 5, false), true);
  assert.equal(isPublicationPresentationDevice('web', 'Linux x86_64', 1, true), true);
  assert.equal(isPublicationPresentationDevice('desktop', 'Windows NT', 0, false), false);
  assert.equal(isPublicationPresentationDevice('web', 'Macintosh', 0, false), false);
});

test('pagination ignores ProseMirror caret separators while preserving authored media and tab layout', () => {
  const canvas = readFileSync(new URL('../src/components/PublicationDocumentCanvas.tsx', import.meta.url), 'utf8');
  const tabs = readFileSync(new URL('../src/editor/extensions/OmiTabExtension.ts', import.meta.url), 'utf8');
  assert.ok(canvas.includes("img:not(.ProseMirror-separator), video, svg, canvas, iframe"));
  assert.ok(canvas.includes('img.ProseMirror-separator, br.ProseMirror-trailingBreak'));
  assert.ok(canvas.includes('resizeObserver.observe(element)'));
  assert.ok(tabs.includes("if (!view.dom.querySelector('[data-omi-tab]')) return;"));
  assert.ok(tabs.indexOf('if (!tabs.length) return;') < tabs.indexOf('const rootRect = root.getBoundingClientRect()'));
  assert.ok(tabs.includes('if (tab.style.width !== nextWidth) tab.style.width = nextWidth;'));
});

test('medium-long publications use worker pagination and retain measured plain-text geometry', () => {
  const canvas = readFileSync(new URL('../src/components/PublicationDocumentCanvas.tsx', import.meta.url), 'utf8');
  assert.match(canvas, /const LARGE_PUBLICATION_DOCUMENT_NODE_COUNT = 256;/);
  assert.match(canvas, /worker\?\.available && measuredBlocks\.length > LARGE_PUBLICATION_DOCUMENT_NODE_COUNT/);
  // Top-level reparenting is harmless only when the exact measured DOM
  // nodes remain in the same order, regardless of page-master widths.
  assert.ok(canvas.includes("if (target instanceof HTMLElement && measuredEditors.has(target) && record.type === 'childList'"));
  assert.ok(canvas.includes("measuredEditors = new Set(content.querySelectorAll<HTMLElement>('.omi-continuous-tiptap-editor'))"));
  assert.ok(canvas.includes('changedNodes.every(node => node instanceof HTMLElement && measuredFlowSet.has(node))'));
  assert.ok(canvas.includes('next.length === measuredFlowElements.length && next.every((item, index) => item.element === measuredFlowElements[index])'));
  assert.ok(canvas.includes('if (sameFlow) continue;'));
  // Inline plain-text geometry retains the stricter uniform-width guard.
  assert.ok(canvas.includes('pagination.preparedScale === scale'));
  assert.ok(canvas.includes('projectionMatchesScale ? pagination.flowBreaks : EMPTY_PUBLICATION_FLOW_BREAKS'));
  assert.ok(canvas.includes('if (uniformProjectionWidth && block && content.contains(block)'));
  assert.ok(canvas.includes("span.omi-publication-flow-break, img.ProseMirror-separator"));
  assert.ok(canvas.includes('textCharacterTop(range, textNode, middle)'));
});


test('DTP-01 workspace preferences are bounded, versioned and independent of the manuscript', () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  assert.equal(readPublicationDockWidth(storage), PUBLICATION_DOCK_WIDTH.default);
  savePublicationDockWidth(412.4, storage);
  assert.equal(readPublicationDockWidth(storage), 412);
  assert.deepEqual(JSON.parse(values.get(PUBLICATION_WORKSPACE_STORAGE_KEY)!), { version: 1, dockWidth: 412 });
  for (const [value, expected] of [[-1, 194], [9999, 680], [NaN, 260], [Infinity, 260], ['300', 260]] as const) {
    assert.equal(normalizePublicationDockWidth(value), expected);
  }
  for (const invalid of ['broken', 'null', '[]', '{"version":2,"dockWidth":400}', '{"version":1,"dockWidth":"300"}']) {
    values.set(PUBLICATION_WORKSPACE_STORAGE_KEY, invalid);
    assert.equal(readPublicationDockWidth(storage), PUBLICATION_DOCK_WIDTH.default);
  }
  const unavailable = { getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('denied'); } };
  assert.equal(readPublicationDockWidth(unavailable), PUBLICATION_DOCK_WIDTH.default);
  assert.doesNotThrow(() => savePublicationDockWidth(400, unavailable));
});

test('DTP-01 workspace regions and panel identities preserve the compact export boundary', () => {
  assert.equal(new Set(publicationPanelIds).size, publicationPanelIds.length);
  assert.equal(new Set(Object.values(publicationWorkspaceRegions)).size, 5);
  assert.deepEqual(publicationPanelIds.filter(panel => publicationPanelAvailable(panel, true)), ['export']);
  assert.ok(publicationPanelIds.every(panel => publicationPanelAvailable(panel, false)));
  assert.match(styleEditor, /useState\(\(\) => readPublicationDockWidth\(workspaceStorage\)\)/);
  assert.match(styleEditor, /savePublicationDockWidth\(sidebarWidth, workspaceStorage\)/);
  assert.match(styleEditor, /publicationWorkspaceRegions\.shell/);
  assert.match(styleEditor, /publicationWorkspaceRegions\.controls/);
  assert.match(styleEditor, /publicationWorkspaceRegions\.canvas/);
  assert.match(styleEditor, /publicationWorkspaceRegions\.inspector/);
});

test('DTP-03 places settings in a distinct right dock while preserving compact export', () => {
  assert.match(styleEditor, /publicationWorkspaceRegions\.dock/);
  assert.match(styleEditor, /right - event\.clientX/);
  assert.match(editorStyles, /\.publication-workspace-dock\[hidden\]\s*\{\s*display: none/);
  assert.match(editorStyles, /\.publication-workspace-dock:not\(\[hidden\]\)[\s\S]*grid-column: 3/);
  assert.match(editorStyles, /publication-style-editor-shell--compact-export \.publication-style-ribbon-panel--export/);
});

test('DTP-05 grid preferences are optional and physically bounded', () => {
  assert.equal(DEFAULT_PUBLICATION_VIEW_OPTIONS.showBaselineGrid, false);
  assert.equal(DEFAULT_PUBLICATION_VIEW_OPTIONS.showDocumentGrid, false);
  assert.equal(DEFAULT_PUBLICATION_VIEW_OPTIONS.showVerticalRuler, false);
  assert.equal(normalizeGridSpacing(NaN, 12, 4, 72), 12);
  assert.equal(normalizeGridSpacing('8', 5, 1, 50), 5);
  assert.equal(normalizeGridSpacing(0, 12, 4, 72), 4);
  assert.equal(normalizeGridSpacing(100, 5, 1, 50), 50);
  assert.equal(normalizeGridSpacing(7.5, 5, 1, 50), 7.5);
  assert.match(documentCanvas, /gridOptions\.baselineGridPt \* PIXELS_PER_POINT \* scale/);
  assert.match(documentCanvas, /gridOptions\.documentGridMm \* PIXELS_PER_MM \* scale/);
  assert.match(documentCanvas, /!previewOnly && !presentation && showRuler && gridOptions\?\.showVerticalRuler/);
  assert.match(editorStyles, /@media print \{\s*\.publication-document-grid-aid,\s*\.publication-document-vertical-ruler \{ display: none !important; \}/);
});


test('DTP-11 validates Unicode scalar input and curated typography characters', () => {
  for (const [input, expected] of [['U+2014', '—'], ['202f', '\u202f'], ['1F600', '😀'], ['003C', '<'], ['03A9', 'Ω'], ['00a0', '\u00a0']]) {
    assert.equal(publicationUnicodeCharacter(input!), expected);
  }
  for (const input of ['', 'U+', '110000', 'D800', 'DFFF', '0000', '000A', '202E', '200B', 'E000', 'FFFF', '2028', '<script>', '0x2014']) {
    assert.equal(publicationUnicodeCharacter(input), undefined);
  }
  const codes = publicationCharacterGroups.flatMap(group => [...group.codes] as number[]);
  assert.equal(new Set(codes).size, codes.length);
  for (const code of codes) assert.equal(publicationUnicodeCharacter(publicationCodePointLabel(code)), String.fromCodePoint(code));
});


test('DTP-12 resource inventory finds nested and disabled matter assets and stored links without mutation', async () => {
  const manuscript = createTestManuscript();
  const asset = await createAssetMetadata(new Uint8Array([1, 2, 3]), { id: 'asset-one', fileName: 'figure.png', mediaType: 'image/png' });
  const unused = { ...asset, id: 'unused' };
  manuscript.assets = [asset, unused];
  const linkedText = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: 'Example', marks: [{ type: 'omiLink', attrs: { href: 'https://example.org/' } }] },
  ] }] });
  manuscript.sections[0]!.blocks[0]!.content = linkedText;
  manuscript.sections[0]!.children = [{ id: 'nested', title: 'Nested', blocks: [
    createImageBlock({ assetId: asset.id, src: '', alt: 'Figure', mediaType: 'image/png' }, 'image-one'),
    createImageBlock({ assetId: 'missing', src: '', alt: 'Missing', mediaType: 'image/png' }, 'image-missing'),
    { id: 'linked', type: 'paragraph', content: linkedText },
  ] }];
  const matter = createPublicationMatter(manuscript);
  matter.pages[0]!.image = { assetId: asset.id, alt: 'Cover', fit: 'contain' };
  manuscript.extensions = { [PUBLICATION_MATTER_EXTENSION]: matter };
  const before = structuredClone(manuscript);
  const inventory = collectPublicationResources(manuscript);
  assert.equal(inventory.assets.find(item => item.id === asset.id)?.locations.length, 2);
  assert.equal(inventory.assets.find(item => item.id === 'unused')?.locations.length, 0);
  assert.equal(inventory.assets.find(item => item.id === 'missing')?.asset, undefined);
  assert.equal(inventory.visuals.length, 2);
  assert.equal(inventory.links.length, 1);
  assert.equal(inventory.links[0]?.locations.length, 2);
  assert.deepEqual(manuscript, before);
  assert.equal(publicationPanelAvailable('resources', true), false);
});


test('DTP-14 presets preserve every stable tool identity and a separate custom layout', () => {
  const values = new Map<string,string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  const initial = defaultPublicationWorkspacePreferences();
  assert.deepEqual(readPublicationWorkspacePreferences(storage), initial);
  for (const preset of publicationWorkspacePresets) {
    const arrangement = activePublicationArrangement({ ...initial, preset });
    assert.deepEqual([...arrangement.groupOrder].sort(), [...publicationToolGroups].sort());
    for (const group of publicationToolGroups) assert.deepEqual([...arrangement.toolOrder[group]].sort(), [...publicationTools[group]].sort());
  }
  assert.equal(activePublicationArrangement({ ...initial, preset: 'press' }).groupOrder[0], 'delivery');
  assert.equal(activePublicationArrangement({ ...initial, preset: 'graphics' }).toolOrder.layout[0], 'frames');
  const custom = normalizePublicationArrangement({ groupOrder: ['delivery', 'invalid', 'delivery'], toolOrder: { text: ['typography', 'invalid', 'typography'] }, dockSide: 'left' });
  assert.equal(custom.groupOrder[0], 'delivery');
  assert.equal(custom.toolOrder.text[0], 'typography');
  assert.equal(custom.dockSide, 'left');
  const prefs = { preset: 'custom' as const, custom };
  savePublicationWorkspacePreferences(prefs, storage);
  assert.deepEqual(readPublicationWorkspacePreferences(storage), prefs);
  assert.equal(activePublicationArrangement({ ...prefs, preset: 'layout' }).dockSide, 'right');
  assert.deepEqual(activePublicationArrangement(prefs), custom);
  assert.deepEqual(moveWorkspaceItem(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(moveWorkspaceItem(['a', 'b', 'c'], 'a', 'c'), ['b', 'c', 'a']);
  assert.deepEqual(moveWorkspaceItem(['a', 'b'], 'x', 'a'), ['a', 'b']);
  values.set(PUBLICATION_ARRANGEMENT_KEY, '{"version":99}');
  assert.deepEqual(readPublicationWorkspacePreferences(storage), initial);
  const unavailable = { getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('denied'); } };
  assert.deepEqual(readPublicationWorkspacePreferences(unavailable), initial);
  assert.doesNotThrow(() => savePublicationWorkspacePreferences(prefs, unavailable));
  assert.equal(publicationPanelAvailable('workspace', true), false);
});


test('DTP-15 workspace-only changes retain stable canvas props and fixed-scale measurement boundaries', () => {
  assert.match(documentCanvas, /export const PublicationDocumentCanvas = memo\(function PublicationDocumentCanvas/);
  assert.match(styleEditor, /const canvasDisplayOptions = useMemo/);
  assert.match(styleEditor, /displayOptions=\{canvasDisplayOptions\}/);
  assert.match(styleEditor, /const onDisplayOptionChange = useCallback/);
  assert.match(styleEditor, /const changeDocumentViewMode = useCallback/);
  assert.match(documentCanvas, /if \(!active \|\| viewMode !== 'print' \|\| zoom !== 'fit'\) return;/);
  assert.match(documentCanvas, /content\.dataset\.publicationLayoutPasses = String\(\+\+layoutPassCount\.current\)/);
  assert.match(documentCanvas, /content\.dataset\.publicationLayoutCommits = String\(\+\+layoutCommitCount\.current\)/);
  assert.match(documentCanvas, /headerSectionById\.get/);
  assert.match(documentCanvas, /insertedPageByIndex\.get\(index\)/);
});


test('DTP-16 command registry covers every tool and rejects unavailable actions', () => {
  const ids = Object.keys(publicationCommandDefinitions) as PublicationToolId[];
  assert.deepEqual([...ids].sort(), Object.values(publicationTools).flat().sort());
  assert.equal(new Set(Object.values(publicationCommandDefinitions).map(definition => definition.category)).size, publicationCommandCategories.length);
  const names = Object.fromEntries(ids.map(id => [id, id])) as Record<PublicationToolId, string>;
  const executed: PublicationToolId[] = [];
  const handlers = Object.fromEntries(ids.map(id => [id, () => { executed.push(id); }])) as Record<PublicationToolId, () => void>;
  const context = { viewMode: 'print' as const, previewOnly: false, presentation: false, matterToolsOpen: false };
  const registry = createPublicationCommandRegistry(context, names, handlers, { ruler: true });
  assert.equal(registry.ruler.active, true);
  for (const id of ids) assert.equal(executePublicationCommand(registry, id), true);
  assert.deepEqual(executed, ids);
  executed.length = 0;
  const compact = createPublicationCommandRegistry({ ...context, previewOnly: true }, names, handlers);
  for (const id of ids) assert.equal(executePublicationCommand(compact, id), id === 'export');
  assert.deepEqual(executed, ['export']);
  for (const id of ids) {
    assert.equal(publicationCommandAvailable(id, { ...context, presentation: true }), false);
    assert.equal(publicationCommandAvailable(id, { ...context, matterToolsOpen: true }), false);
  }
  for (const id of ['pageStyles', 'thumbnails', 'page', 'margins', 'proofing'] as const) {
    assert.equal(publicationCommandAvailable(id, { ...context, viewMode: 'html' }), false);
  }
  assert.equal(publicationCommandAvailable('export', { ...context, viewMode: 'html' }), true);
});


test('DTP-17 shortcut assignment rejects conflicts, invalid keys and unsafe event contexts', () => {
  const initial = { ...DEFAULT_PUBLICATION_SHORTCUTS };
  assert.deepEqual(assignPublicationShortcut(initial, 'resources', 'KeyP'), { ok: false, conflict: 'thumbnails' });
  assert.deepEqual(assignPublicationShortcut(initial, 'resources', 'Enter'), { ok: false });
  const result = assignPublicationShortcut(initial, 'resources', 'KeyR');
  assert.equal(result.ok, true);
  if (!result.ok) throw new Error('Expected assignment');
  assert.equal(initial.thumbnails, 'KeyP');
  const event = { ctrlKey: true, altKey: true, shiftKey: true, metaKey: false, code: 'KeyR',
    repeat: false, isComposing: false, defaultPrevented: false, getModifierState: (_key: string) => false };
  assert.equal(matchPublicationShortcut(result.bindings, event), 'resources');
  for (const patch of [{ ctrlKey: false }, { altKey: false }, { shiftKey: false }, { metaKey: true },
    { repeat: true }, { isComposing: true }, { defaultPrevented: true }, { code: 'Enter' }, { getModifierState: () => true }]) {
    assert.equal(matchPublicationShortcut(result.bindings, { ...event, ...patch }), undefined);
  }
  assert.equal(publicationShortcutIds.some(id => ['save', 'reset', 'ojs'].includes(id)), false);
  assert.deepEqual(normalizePublicationShortcuts({ styles: 'KeyA', resources: 'KeyA', ruler: 'Enter', unknown: 'KeyB' }), { styles: 'KeyA' });
  const removed = assignPublicationShortcut(result.bindings, 'resources', '');
  assert.equal(removed.ok && removed.bindings.resources, undefined);
  const values = new Map<string,string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
  assert.deepEqual(readPublicationShortcuts(storage), initial);
  savePublicationShortcuts(result.bindings, storage);
  assert.deepEqual(readPublicationShortcuts(storage), result.bindings);
  savePublicationShortcuts({}, storage);
  assert.deepEqual(readPublicationShortcuts(storage), {});
  values.set(PUBLICATION_SHORTCUTS_KEY, '{"version":99}');
  assert.deepEqual(readPublicationShortcuts(storage), initial);
});


test('LCC-06: original raster metadata is bounded and distinguishes declarations from unknown evidence', () => {
  const pngChunk = (name: string, data: Uint8Array) => {
    const bytes = Buffer.alloc(12 + data.length);
    bytes.writeUInt32BE(data.length, 0); bytes.write(name, 4, 'ascii'); bytes.set(data, 8);
    return bytes;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1200, 0); ihdr.writeUInt32BE(600, 4);
  const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), pngChunk('IHDR', ihdr),
    pngChunk('iCCP', Buffer.from([97,0,0,120])), pngChunk('acTL', Buffer.alloc(8)), pngChunk('IDAT', Buffer.alloc(0))]);
  // Synthetic metadata-only fixtures; neither profile nor pixels are validated.
  assert.deepEqual(inspectRasterHeader(png), {mediaType:'image/png',icc:'present',exif:'unknown',animation:'present'});
  assert.equal(inspectRasterHeader(png.subarray(0, 24))?.icc, 'unknown');
  const jpegSegment = (kind: number, data: Buffer) => {
    const bytes = Buffer.alloc(4 + data.length);
    bytes[0] = 255; bytes[1] = kind; bytes.writeUInt16BE(data.length + 2, 2); data.copy(bytes, 4);
    return bytes;
  };
  const jpeg = Buffer.concat([Buffer.from([255,216]), jpegSegment(0xe2, Buffer.from('ICC_PROFILE\0\x01\x01abc')),
    jpegSegment(0xe1, Buffer.from('Exif\0\0data')), jpegSegment(0xda, Buffer.from([1,1,0,0,63,0]))]);
  assert.deepEqual(inspectRasterHeader(jpeg), {mediaType:'image/jpeg',icc:'present',exif:'present',animation:'not-detected'});
  const webp = Buffer.alloc(30);
  webp.write('RIFF',0); webp.writeUInt32LE(22,4); webp.write('WEBPVP8X',8); webp.writeUInt32LE(10,16); webp[20]=0x2a;
  assert.deepEqual(inspectRasterHeader(webp), {mediaType:'image/webp',icc:'present',exif:'present',animation:'present'});
  assert.equal(inspectRasterHeader(webp.subarray(0, 25))?.animation,'unknown');
  assert.equal(inspectRasterHeader(Buffer.from('not an image')),undefined);
});

test('LCC-06: local asset inspection verifies exact original bytes and does not infer a valid ICC profile', async () => {
  const png = Buffer.alloc(24);
  png.set([137,80,78,71,13,10,26,10]); png.write('IHDR',12); png.writeUInt32BE(1200,16); png.writeUInt32BE(600,20);
  const original = Buffer.from(png);
  const asset = await createAssetMetadata(png, {id:'image-1',mediaType:'image/png',fileName:'figure.png'});
  const read = async (doc: string, id: string) => {
    assert.equal(doc,'document-1'); assert.equal(id,'image-1'); return png;
  };
  const evidence = await inspectLocalPublicationAsset('document-1','image-1',asset,read);
  assert.equal(evidence.status,'verified');
  assert.ok('sha256' in evidence);
  assert.equal(evidence.sha256, asset.checksum.value);
  assert.deepEqual(evidence.pixels,{width:1200,height:600});
  assert.equal(evidence.raster?.icc,'unknown');
  assert.equal(evidence.mediaTypeMismatch,false);
  assert.deepEqual(png,original);
  const wrongFormat = await inspectLocalPublicationAsset('document-1','image-1',{...asset,mediaType:'image/jpeg'},read);
  assert.ok('sha256' in wrongFormat && wrongFormat.mediaTypeMismatch);
  png[23] ^= 1;
  assert.equal((await inspectLocalPublicationAsset('document-1','image-1',asset,read)).status,'mismatch');
  assert.equal((await inspectLocalPublicationAsset('document-1','image-1',undefined,read)).status,'unverified');
  assert.equal((await inspectLocalPublicationAsset('document-1','image-1',asset,async () => undefined)).status,'missing');
});

test('LCC-06: bounded screen mode refuses oversized raster sources without replacing their bytes', async () => {
  const png = Buffer.alloc(24);
  png.set([137,80,78,71,13,10,26,10]); png.write('IHDR',12); png.writeUInt32BE(100_000,16); png.writeUInt32BE(100_000,20);
  const original = Buffer.from(png);
  const result = await screenImageRendition(png,'image/png',640);
  assert.equal(result.previewUnavailable,'source-limit');
  assert.equal(result.blob.size,0);
  assert.deepEqual(result.originalDimensions,{width:100_000,height:100_000});
  assert.deepEqual(png,original);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(screenImageRendition(png,'image/png',640,undefined,controller.signal), {name:'AbortError'});
  const size = screenRenditionSize({width:8000,height:8000},Infinity);
  assert.deepEqual(size,{width:640,height:640});
  const large = screenRenditionSize({width:8000,height:8000},4096);
  assert.ok(large.width * large.height <= 8_500_000);
});


class TestLocalWorker implements LocalWorkerPort<string> {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  sent: string[] = [];
  terminated = 0;
  postMessage(message: string) { this.sent.push(message); }
  terminate() { this.terminated++; }
}
const decodeWorkerTestReply = (value: unknown) => typeof value === 'string' ? value : undefined;

test('LCC-07: worker completion validates its result and releases the worker exactly once', async () => {
  const port = new TestLocalWorker();
  const promise = runBoundedLocalWorker(() => port, 'request', decodeWorkerTestReply, 1000);
  assert.deepEqual(port.sent, ['request']);
  const reply = port.onmessage!;
  reply({data:'result'} as MessageEvent);
  reply({data:'late result'} as MessageEvent);
  assert.deepEqual(await promise, {status:'completed', value:'result'});
  assert.equal(port.terminated, 1);
  assert.equal(port.onmessage, null);
  assert.equal(port.onerror, null);
  assert.equal(port.onmessageerror, null);
});

test('LCC-07: active cancellation terminates the worker and rejects late results', async () => {
  const port = new TestLocalWorker();
  const controller = new AbortController();
  const pending = runBoundedLocalWorker(() => port, 'request', decodeWorkerTestReply, 1000, controller.signal);
  const oldReply = port.onmessage!;
  controller.abort();
  oldReply({data:'late result'} as MessageEvent);
  await assert.rejects(pending, {name:'AbortError'});
  assert.equal(port.terminated, 1);
  let started = false;
  await assert.rejects(runBoundedLocalWorker(() => {started = true; return port;}, 'request',
    decodeWorkerTestReply, 1000, controller.signal), {name:'AbortError'});
  assert.equal(started, false);
});

test('LCC-07: failed, malformed and timed-out jobs release local resources', async () => {
  const broken = new TestLocalWorker();
  const invalid = runBoundedLocalWorker(() => broken,'request',decodeWorkerTestReply,1000);
  broken.onmessage!({data:{unexpected:true}} as MessageEvent);
  assert.deepEqual(await invalid, {status:'failed',reason:'invalid-response'});
  assert.equal(broken.terminated, 1);
  const failed = new TestLocalWorker();
  const error = runBoundedLocalWorker(() => failed,'request',decodeWorkerTestReply,1000);
  failed.onerror!(new Event('error'));
  assert.deepEqual(await error, {status:'failed',reason:'runtime'});
  assert.equal(failed.terminated, 1);
  const stalled = new TestLocalWorker();
  assert.deepEqual(await runBoundedLocalWorker(() => stalled,'request',decodeWorkerTestReply,5),
    {status:'failed',reason:'timeout'});
  assert.equal(stalled.terminated, 1);
  assert.deepEqual(await runBoundedLocalWorker(() => {throw Error('unavailable');},'request',decodeWorkerTestReply,1000),
    {status:'failed',reason:'startup'});
});

test('LCC-07: screen worker responses use a versioned protocol and bounded raster outputs', () => {
  assert.equal(decodeScreenImageWorkerReply({kind:'screen-raster/2',status:'unsupported'}),undefined);
  assert.equal(decodeScreenImageWorkerReply({kind:'screen-raster/1',status:'completed',blob:new Blob()}),undefined);
  assert.equal(decodeScreenImageWorkerReply({kind:'screen-raster/1',status:'completed',blob:new Blob(['svg'],{type:'image/svg+xml'})}),undefined);
  assert.deepEqual(decodeScreenImageWorkerReply({kind:'screen-raster/1',status:'unsupported'}),
    {kind:'screen-raster/1',status:'unsupported'});
});

test('only the mobile reader tolerates unresolved figures and it still enforces the output profile', async () => {
  const { renderMobileReaderHtml, renderStyleBasedHtml } = await import('../src/services/publicationStyleExport.ts');
  const manuscript = createTestManuscript();
  manuscript.sections[0]!.blocks.push(createImageBlock({
    assetId: 'absent', src: 'https://images.invalid/no-fallback', mediaType: 'image/png',
    alt: 'Unavailable plate', caption: 'Retained caption',
  }));
  const profile = resolvePublicationProfile(manuscript);
  const html = await renderMobileReaderHtml(manuscript, profile);
  assert.match(html, /<figcaption>Retained caption<\/figcaption>/);
  assert.match(html, /<img src="" alt="Unavailable plate"/);
  assert.doesNotMatch(html, /images\.invalid/);
  for (const target of ['html', 'print'] as const) {
    await assert.rejects(renderStyleBasedHtml(manuscript, profile, target), /missing asset metadata absent/);
  }
  await assert.rejects(renderMobileReaderHtml(manuscript, {
    ...profile, rules: { ...profile.rules, outputs: profile.rules.outputs.filter(format => format !== 'html') },
  }), /does not declare HTML output support/);
});
