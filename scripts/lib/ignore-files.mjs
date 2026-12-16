/**
 * The hook parser skips a file when its full path contains an `ignoreFiles` entry as plain text, so a
 * glob such as `**\/tests/**` never matches. This turns each glob into the text it stands for: `/tests/`.
 *
 * @param {string[]} globs
 * @param {string} inputDir  Folder being parsed. Text already in its path is left out, or every file would be skipped.
 * @returns {string[]}
 */
export function toPathFragments(globs, inputDir) {
  return globs
    .map((glob) => glob.split(/\*+/).reduce((longest, part) => (part.length > longest.length ? part : longest), ''))
    .filter((fragment) => fragment && !`${inputDir}/`.includes(fragment));
}
