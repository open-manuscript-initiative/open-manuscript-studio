import type { HelpTopic } from './help';
import type { DetailedHelpTopic } from './helpDetailed';

export function normalizeHelpSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Keep the topic introduction and tips visible when only a section matches.
export function filterHelpTopics<T extends HelpTopic & { detailed?: DetailedHelpTopic | null }>(
  topics: T[], normalizedQuery: string,
): T[] {
  if (!normalizedQuery) return topics;
  return topics.flatMap((topic) => {
    const detailed = topic.detailed;
    const searchable = [
      topic.title,
      topic.body,
      ...(topic.tips ?? []),
      detailed?.location,
      ...(detailed?.steps ?? []),
      ...(detailed?.checks ?? []),
    ].filter((value): value is string => Boolean(value)).join('\n');
    if (normalizeHelpSearch(searchable).includes(normalizedQuery)) return [topic];

    const sections = topic.sections?.filter((section) =>
      normalizeHelpSearch([section.title, section.body, ...(section.tips ?? [])].join('\n')).includes(normalizedQuery),
    );
    return sections?.length ? [{ ...topic, sections }] : [];
  });
}
