import type { PluginServerContext } from "@getpaseo/plugin/server";
import { ServerAnnotationStore } from "./server/store";
import {
  listAnnotationsRpc,
  searchAnnotationsRpc,
  syncAnnotationsRpc,
} from "./shared/annotations";

export default function contribute(server: PluginServerContext) {
  const store = new ServerAnnotationStore();

  server.handle(searchAnnotationsRpc, async (input) => store.search(input));
  server.handle(syncAnnotationsRpc, async (input) => store.sync(input));
  server.handle(listAnnotationsRpc, async (input) => store.list(input));

  server.addHook("agent.turn.before", async ({ agent }) => {
    store.clear(agent.id);
  });

  server.addHook("agent.archive.after", async ({ agent }) => {
    store.clear(agent.id);
  });

  return () => {};
}
