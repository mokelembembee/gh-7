// Reference-data routes shared by the cook flow (the ingredient catalog behind
// the fridge picker, and the shelf of dishes a cook has unlocked). Not under
// /groups — identical for every user, and a trophy outlives the group it was
// won in. Backend-agnostic (reads SurrealDB reference data); kept when the
// Stream cook module was deleted.
import { Elysia } from "elysia";
import { ingredientCatalog, recipeSets, unlockedRecipes } from "../recipes";
import { currentUser } from "./context";

export const chatCatalogRoutes = new Elysia()
  .get("/cook/ingredients", async ({ cookie }) => {
    const { token } = await currentUser(cookie);
    return { ingredients: await ingredientCatalog(token) };
  })
  .get("/cook/unlocked", async ({ cookie }) => {
    const { token } = await currentUser(cookie);
    const [unlocked, sets] = await Promise.all([unlockedRecipes(token), recipeSets(token)]);
    return { unlocked, sets };
  });
