import { ResultHistory } from '../../components/code/ResultHistory';
import { useContext } from 'react';
import { ReviewCodeContext } from '../../components/code/useCodeEditor';
import { codeEditorCopy } from '../../i18n/codeEditor';
import { resultStatus } from '../codeDocument';
import type { DataVisual } from '../../model/refreshVisualData';
import { mergeAttributes, Node } from '@tiptap/core';
import {
  NodeViewWrapper,
  useEditorState,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from '@tiptap/react';

import { useStudioStore } from '../../app/useStudioStore';
import { VisualBlockEditor } from '../../components/VisualBlockEditor';
import { OMI_VISUAL_NODE } from '../continuousManuscriptDocument';
import {
  collectCrossReferenceTargets,
  formatCrossReferenceLabel,
} from '../../model/crossReferences';
import type { OmiBlock, OmiVisualBlockData } from '../../types/omi';
import { tCatalog, useTranslation } from '../../i18n';

export const OmiVisualBlockExtension = Node.create({
  name: OMI_VISUAL_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      omiVisual: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-omi-visual-block]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-omi-visual-block': 'true',
        contenteditable: 'false',
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ContinuousVisualBlockView);
  },
});

function LinkedResultStatus({ editor, id, data }: { editor: NodeViewProps['editor']; id: string; data: DataVisual }) {
  const { locale } = useTranslation();
  const copy = codeEditorCopy(locale);
  const review = useContext(ReviewCodeContext);
  const status = useEditorState({ editor, selector: ({ editor }) => resultStatus(editor.state.doc, data) });
  if (!status || status === 'current') return null;
  return <div className="omi-linked-status" data-status={status}>
    <span role="status">{copy[status]}</span>
    {review && status !== 'missingSource' && <button type="button" onClick={() => review(id)}>{copy.reviewCode}</button>}
  </div>;
}

function ContinuousVisualBlockView({ editor, node, selected }: NodeViewProps) {
  const manuscript = useStudioStore((state) => state.manuscript);
  const blockId = stringAttribute(node.attrs.omiBlockId);
  const location = manuscript.sections
    .map((section) => ({
      section,
      blockIndex: section.blocks.findIndex((block) => block.id === blockId),
    }))
    .find(({ blockIndex }) => blockIndex >= 0);
  const storedBlock = location?.section.blocks[location.blockIndex];
  const target = collectCrossReferenceTargets(manuscript).find(
    (candidate) => candidate.id === blockId,
  );
  const visual = storedBlock?.visual ?? node.attrs.omiVisual as OmiVisualBlockData | undefined;
  const block: OmiBlock | null = visual
    ? {
        ...(storedBlock ?? {}),
        id: blockId,
        type: stringAttribute(node.attrs.omiBlockType) || visual.kind,
        content: '',
        visual,
      }
    : null;

  return (
    <NodeViewWrapper
      className={`omi-numbered-object omi-continuous-visual omi-block-editor${selected ? ' ProseMirror-selectednode' : ''}`}
      data-section-id={stringAttribute(node.attrs.omiSectionId)}
      data-block-id={blockId}
      data-cross-reference-target={target?.kind}
      id={`omi-target-${blockId}`}
      contentEditable={false}
    >
      {block?.visual && location ? (
        <>
          {target ? (
            <div className="omi-numbered-object-label">
              {formatCrossReferenceLabel(
                { targetId: target.id, displayStyle: 'label-number' },
                target,
                manuscript.locale,
              )}
            </div>
          ) : null}
          {(visual?.kind === 'chart' || visual?.kind === 'table') && visual.sourceCodeBlockId &&
            <>
              <LinkedResultStatus editor={editor} id={blockId} data={visual} />
              {visual.resultHistory && <ResultHistory editor={editor} id={blockId} data={visual} />}
            </>}
          <VisualBlockEditor
            block={block as OmiBlock & { visual: OmiVisualBlockData }}
            sectionId={location.section.id}
            blockIndex={location.blockIndex}
          />
        </>
      ) : (
        <div className="omi-visual-block omi-visual-block--missing">{tCatalog("/uncataloguedUi/editor-extensions-omivisualblockextension/visual-element-b542d6d")}</div>
      )}
    </NodeViewWrapper>
  );
}

function stringAttribute(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
