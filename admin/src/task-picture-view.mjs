/**
 * The pictures of a task as the console keeps, reads and names them (issue #1697, `DES-TASK-PICTURES`). The rules and the keys are the worker's
 * (`@edgehero/pi-dispatch/task-pictures`); this holds the clients and the sentences.
 *
 * Operators alone add and see one. Every other reader gets a number (`picturesSaid`), and the words under one nowhere but to an operator.
 */
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { consoleAnswerBy } from "@edgehero/pi-dispatch/console-answer";
import { makeTaskPictures, picturesAsked, picturesSaid } from "@edgehero/pi-dispatch/task-pictures";
import { TODO_PHOTO_REFUSALS, readTodoPhoto } from "@edgehero/pi-dispatch/todo-photo";
import { boundedClient, dropClient, within } from "./job-actions.mjs";

/** Where an operator's page looks at one. */
export const TASK_PICTURE_PATH = "/api/task-picture";
export const taskPictureHref = (id) => `${TASK_PICTURE_PATH}?id=${id}`;

/** Why a file is not taken: a photo's own sentences, of a picture, since most are of a screen. */
export const TASK_PICTURE_REFUSALS = Object.freeze(Object.fromEntries(Object.entries(TODO_PHOTO_REFUSALS).map(([why, said]) => [why, said.replace(/photo/g, "picture")])));
export const PICTURES_FULL = "The pictures and photos of all tasks together take the most that is kept. Make the task without this one, or try again after others are gone.";

/** The reads over the console's held client. Each answers an object, `{ error }` where Valkey gave none. */
export function makeTaskPictureService({ redis, aliasOf, pictures = makeTaskPictures({ redis, ...(aliasOf && { aliasOf }) }) }) {
  return { look: (asked) => pictures.look(asked), listOf: (item) => pictures.listOf(item), read: (id) => pictures.read(id) };
}

/**
 * Keep the picture a person adds to a new task, checked and built again first (`readTodoPhoto`), so a refused file never reaches the store.
 * `{ picture: { id, type, width, height, bytes } }`, `{ refusal }`, or `{ unreachable }` where Valkey did not answer. On a client of its own, as a To do's photo is.
 */
export async function keepTaskPicture({ url, bytes, by, redisFn = makeRedisClient, now = () => Date.now(), timeoutMs = 5000 }) {
  const who = consoleAnswerBy({ by });
  if (who === null) return { refusal: "This console token has no name a picture can be kept under." };
  const read = readTodoPhoto(bytes);
  if (read.refused) return { refusal: TASK_PICTURE_REFUSALS[read.refused] ?? "The picture could not be read." };
  const redis = boundedClient(redisFn, url);
  try {
    const got = await within(makeTaskPictures({ redis, now }).add({ photo: read.photo, by: who }), timeoutMs, () => ({ error: "timeout" }));
    if (got.error) return { unreachable: "Valkey did not answer, so whether the picture was kept is not known. Add it again." };
    if (got.refused) return { refusal: PICTURES_FULL };
    const { id, digest, type, width, height, bytes: size } = got.picture;
    return { picture: { id, type, width, height, bytes: size }, digest };
  } finally {
    dropClient(redis);
  }
}

/**
 * What a form's `pictures` name, as they are kept now: `{ pictures, line }`, both null for none, or a refusal as an action gives one. Keeps them
 * another hour, which is longer than a machine has to take what they belong to. `nothing` the refusal's last sentence.
 */
export async function picturesOfForm(raw, service, { nothing = "Nothing was made" } = {}) {
  const { asked, refusal } = picturesAsked(raw);
  if (refusal !== undefined) return { refusal: `${refusal}. ${nothing}` };
  if (asked.length === 0) return { pictures: null, line: null };
  const got = await service?.look?.(asked) ?? { error: "unavailable" };
  if (got.error) return { refusal: `the deployment's Valkey did not answer, so whether the pictures are still kept is not known. ${nothing}`, status: 503, state: "valkey" };
  if (got.gone) return { refusal: `${got.gone.length === 1 ? `picture ${got.gone[0]} is` : `pictures ${got.gone.slice(0, -1).join(", ")} and ${got.gone.at(-1)} are`} not kept any more, since one that no task has goes after an hour, or a day after pi drafted from it: take ${got.gone.length === 1 ? "it" : "them"} off and add ${got.gone.length === 1 ? "it" : "them"} again. ${nothing}` };
  return { pictures: got.pictures, line: `${picturesSaid(got.pictures.length)} ${got.pictures.length === 1 ? "goes" : "go"} with it: pi gets ${got.pictures.length === 1 ? "it" : "them"} as files in each of its runs, so the run's model may see ${got.pictures.length === 1 ? "it" : "them"}` };
}
/** The same where the task gets an issue, which says that they are there. */
export const PICTURES_ON_ISSUE = "The issue says only how many there are. They stay here, for operators";
