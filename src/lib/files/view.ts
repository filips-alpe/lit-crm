import type { Annotation } from './meta';

/**
 * A file record as the LIT-31 endpoints send it (never its storage key). Shared by the server
 * (`$lib/server/files/http.ts` builds it) and the attachments panel that renders it.
 */
export interface FileView {
  id: string;
  name: string;
  mime: string;
  size: number | null;
  width: number | null;
  height: number | null;
  thumbnail: boolean;
  parentId: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
  version: string;
  /** LIT-33: pinned as its record's primary image. */
  primary: boolean;
  /** LIT-33: labelled rectangles on an image (fractions of its size). */
  annotations: Annotation[];
}

/** A byte count for people: "812 B", "4.2 KB", "13.0 MB". */
export function formatFileSize(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A file in a project's Files tab (LIT-32): with the record it is attached to, or null for a
 *  project file. An attachment is read-only there (it is managed on its record). */
export interface ProjectFileView extends FileView {
  record: { id: string; title: string | null; typeCode: string; typeColor: string } | null;
}
