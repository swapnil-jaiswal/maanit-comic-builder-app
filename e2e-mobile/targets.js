/**
 * Where the two builds are served: this branch, and main beside it.
 *
 * laptop-same.spec.js needs the app as it was before this work on screen in the
 * same run: built from main, served on a second port, in the same browser. Both
 * are built with the same BASE_PATH; this branch keeps the port the suite has
 * always used, and main takes the next one. A machine that already has another
 * suite running can move both: MOB_PORT and MAIN_PORT.
 */
export const BASE_PATH = process.env.BASE_PATH || '/';

/** This branch's build, on the port the suite has always used. */
export const BRANCH_PORT = Number(process.env.MOB_PORT || 4273);

/** Main's build, beside it: the laptop's "before" picture comes from here. */
export const MAIN_PORT = Number(process.env.MAIN_PORT || BRANCH_PORT + 1);

export const BRANCH_URL = `http://127.0.0.1:${BRANCH_PORT}${BASE_PATH}`;
export const MAIN_URL = `http://127.0.0.1:${MAIN_PORT}${BASE_PATH}`;
