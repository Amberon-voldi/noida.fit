import "server-only";

import { z } from "@/lib/zod";
import { jsonOk } from "@/lib/http";
import { handle, optionalViewer, pageParams, readInput, requireMemberMutation } from "@/lib/community/api";
import { giveKudos, listComments, listKudos, postComment, removeKudos, subjectTypeOf } from "@/lib/community/engagement";

/** The shared bodies of /api/app/{activities|session-posts|posts}/{id}/kudos and /comments. */
type Segment = "activities" | "session-posts" | "posts";

export const kudosRoute = {
  give: (request: Request, segment: Segment, id: string) => handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await giveKudos(viewer, subjectTypeOf(segment), id, await readInput(request, z.unknown(), 1024, { optional: true })));
  }, "Your kudos didn’t go through."),
  remove: (request: Request, segment: Segment, id: string) => handle(async () => jsonOk(await removeKudos(await requireMemberMutation(request), subjectTypeOf(segment), id)), "That didn’t work. Try again."),
  list: (request: Request, segment: Segment, id: string) => handle(async () => {
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listKudos(await optionalViewer(), subjectTypeOf(segment), id, cursor, limit));
  }, "Kudos couldn’t be loaded."),
};

export const commentsRoute = {
  list: (request: Request, segment: Segment, id: string) => handle(async () => {
    const { cursor, limit } = pageParams(request);
    return jsonOk(await listComments(await optionalViewer(), subjectTypeOf(segment), id, cursor, limit));
  }, "Comments couldn’t be loaded."),
  post: (request: Request, segment: Segment, id: string) => handle(async () => {
    const viewer = await requireMemberMutation(request);
    return jsonOk(await postComment(viewer, subjectTypeOf(segment), id, await readInput(request, z.unknown())), 201);
  }, "Your comment couldn’t be posted."),
};
