/**
 * The folders My cast keeps its files in: "Comic Studio/My cast/{Characters,
 * Objects,Backgrounds,Stickers}" (plan B7, wave 2; stickers wave 2).
 *
 * Every folder carries its own `appProperties.app` tag, so it is found by what
 * it is rather than by where it sits: a child who moves a folder inside Drive
 * does not make the app lose the pictures in it. The tags are told apart from
 * the comics folder's own tag, so listing a My cast folder never lists comics.
 *
 * Two laptops can make the same folder at the same moment, and a grown-up can
 * throw one away. So each level is settled the way ensureFolder() settles the
 * comics folder: ask Drive, keep the OLDEST folder with that tag so both
 * laptops settle on the same one, and make a fresh one only when Drive has none
 * that is not in the bin.
 */
/** `appProperties.app` on each My cast folder: one tag per level, never shared. */
export const CAST_FOLDER_TAGS = Object.freeze({
  root: 'comic-studio-cast-root',
  character: 'comic-studio-cast-characters',
  object: 'comic-studio-cast-objects',
  background: 'comic-studio-cast-backgrounds',
  sticker: 'comic-studio-cast-stickers',
});

/** What each folder is called in Drive. Plain words a grown-up reads there. */
export const CAST_FOLDER_NAMES = Object.freeze({
  root: 'My cast',
  character: 'Characters',
  object: 'Objects',
  background: 'Backgrounds',
  sticker: 'Stickers',
});

/** The four kinds, in the order My cast shows them. */
const KINDS = Object.freeze(['character', 'object', 'background', 'sticker']);

/**
 * The oldest folder with one tag, or null. A folder in Drive's bin is not the
 * folder any more — Drive's own query already leaves those out, and the filter
 * here keeps a fake or a stub honest too.
 * @param {object} api
 * @param {string} tag
 * @returns {Promise<object | null>}
 */
async function oldestWithTag(api, tag) {
  const found = (await api.listByApp(tag)).filter((meta) => !meta.trashed);
  // Found newest first: the last one is the folder made first.
  return found.length ? found[found.length - 1] : null;
}

/**
 * The folder with one tag, made when it is missing. A folder made at the same
 * moment by another laptop is settled by asking again and keeping the oldest,
 * exactly as ensureFolder() does for the comics folder.
 * @param {object} api
 * @param {string} tag
 * @param {string} name
 * @param {string | null} parentId
 * @returns {Promise<string>} the folder id
 */
async function ensureTaggedFolder(api, tag, name, parentId) {
  const found = await oldestWithTag(api, tag);
  if (found) return found.id;
  const created = await api.createFolder({ name, parentId: parentId || undefined, appProperties: { app: tag } });
  const oldest = await oldestWithTag(api, tag);
  return oldest ? oldest.id : created.id;
}

/**
 * The folder ids My cast syncs into, making whichever are missing.
 *
 * The grown-up's Drive keeps one "Comic Studio" folder already (it holds the
 * comics), and My cast lives inside it, so nothing appears at the top level
 * beside it.
 * @param {object} api a Drive client (src/save/drive/api.js) or the fake
 * @returns {Promise<{ root: string, character: string, object: string,
 *   background: string, sticker: string }>}
 */
export async function ensureCastFolders(api) {
  const comics = await api.ensureFolder();
  const root = await ensureTaggedFolder(api, CAST_FOLDER_TAGS.root, CAST_FOLDER_NAMES.root, comics.id);
  /** @type {Record<string, string>} */
  const ids = { root };
  for (const kind of KINDS) {
    ids[kind] = await ensureTaggedFolder(api, CAST_FOLDER_TAGS[kind], CAST_FOLDER_NAMES[kind], root);
  }
  return {
    root: ids.root,
    character: ids.character,
    object: ids.object,
    background: ids.background,
    sticker: ids.sticker,
  };
}

/**
 * Folder ids to `.cast` files: what a plan or a list needs to know which folder
 * a kind of item goes in. Kept here so the tag and the kind cannot drift apart.
 * A kind with no folder of its own (a file from a newer version) goes in the
 * root, which every one of our folders is under.
 * @param {{ root: string, character: string, object: string, background: string, sticker: string }} folders
 * @param {string} kind
 * @returns {string}
 */
export function folderForKind(folders, kind) {
  return folders[kind] || folders.root;
}
