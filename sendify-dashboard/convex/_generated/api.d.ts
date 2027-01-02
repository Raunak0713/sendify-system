/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import type * as billing from "../billing.js";
import type * as crons from "../crons.js";
import type * as member from "../member.js";
import type * as migrations from "../migrations.js";
import type * as notification from "../notification.js";
import type * as outbox from "../outbox.js";
import type * as owner from "../owner.js";
import type * as project from "../project.js";
import type * as projectDeletion from "../projectDeletion.js";
import type * as recipientSession from "../recipientSession.js";
import type * as requestLimits from "../requestLimits.js";
import type * as retention from "../retention.js";
import type * as retryConflicts from "../retryConflicts.js";

/**
 * A utility for referencing Convex functions in your app's API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
declare const fullApi: ApiFromModules<{
  billing: typeof billing;
  crons: typeof crons;
  member: typeof member;
  migrations: typeof migrations;
  notification: typeof notification;
  outbox: typeof outbox;
  owner: typeof owner;
  project: typeof project;
  projectDeletion: typeof projectDeletion;
  recipientSession: typeof recipientSession;
  requestLimits: typeof requestLimits;
  retention: typeof retention;
  retryConflicts: typeof retryConflicts;
}>;
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;
