export interface PublicationSurfaceContext {
  hasUser: boolean;
  hasOpenDocument: boolean;
  taskVisible: boolean;
  presentationDevice: boolean;
  viewportPreview: boolean;
  collaborativeOwner: boolean;
}

/** Presentation routing only. The reader uses the already-open document;
 * desktop editing still requires the separate collaboration/session probe. */
export function publicationSurface(context: PublicationSurfaceContext): 'reader' | 'editor' | null {
  if (!context.hasUser || !context.hasOpenDocument || !context.taskVisible) return null;
  if (context.presentationDevice) return 'reader';
  return context.viewportPreview || context.collaborativeOwner ? null : 'editor';
}
