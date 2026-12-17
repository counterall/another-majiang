import { openDB, type DBSchema } from "idb";
import type { Game } from "../../packages/engine/replay.ts";

interface Records extends DBSchema {
  games: { key: string; value: Game; indexes: { date: number } };
}

function connect() {
  return openDB<Records>("queyou-history", 1, {
    upgrade(db) {
      db.createObjectStore("games", { keyPath: "id" }).createIndex("date", "date");
    },
  });
}

export async function saveGame(game: Game) {
  const db = await connect();
  try {
    const tx = db.transaction("games", "readwrite");
    const store = tx.store;
    if (!await store.getKey(game.id)) {
      await store.add(game);
      const ids = await store.index("date").getAllKeys();
      for (const id of ids.slice(0, -100)) await store.delete(id);
    }
    await tx.done;
  } finally {
    db.close();
  }
}

export async function getGames() {
  const db = await connect();
  try {
    return (await db.getAllFromIndex("games", "date")).reverse();
  } finally {
    db.close();
  }
}
