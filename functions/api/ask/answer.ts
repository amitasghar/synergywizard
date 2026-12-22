import { handle, type Env, type GameData } from "../../../server/ask.ts";
import data from "../../../server/lines.gen.json";

export const onRequest = ({ request, env }: { request: Request; env: Env }) => handle("answer", request, env, data as unknown as GameData);
