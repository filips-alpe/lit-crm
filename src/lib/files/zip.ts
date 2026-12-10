/** Most files and bytes one zip download may hold (LIT-32; documented in the README). Shared by
 *  the server's selection check and the Files tab, which shows the cap. */
export const MAX_ZIP_FILES = 200;
export const MAX_ZIP_BYTES = 500 * 1024 * 1024;

/**
 * Entry names for a zip of files (LIT-32): each name as stored (already sanitised on upload),
 * made unique case-insensitively by numbering repeats before the extension ("a.pdf",
 * "a (2).pdf"), so no entry overwrites another when extracted.
 */
export function zipEntryNames(names: readonly string[]): string[] {
  const taken = new Set<string>();
  return names.map((raw) => {
    const name = raw.replace(/[/\\]/g, '_').trim() || 'file';
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let candidate = name;
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${stem} (${n})${ext}`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

/** A download name for a project's zip: its code, made filename-safe. */
export function zipFileName(projectCode: string): string {
  const safe = projectCode.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^_+|_+$/g, '');
  return `${safe || 'files'}-files.zip`;
}
