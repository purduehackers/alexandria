import type { Lead } from "./lead.ts";
export type { Lead };
export type Scope = { channels: string[]; cutoff: string };
export type Field = { kind: string; path: string; text: string };
export type Post = {
  id: string;
  channelId: string;
  channelName: string;
  authorId: string;
  username: string;
  displayName: string | null;
  sentAt: string;
  editedAt?: string | null;
  replyTo: string | null;
  forwardedFrom: string | null;
  mentions: string[];
  body: string;
  fields: Field[];
};
export type Lane =
  | "body"
  | "field"
  | "dense"
  | "reference"
  | "neighbor"
  | "author"
  | "identity"
  | "feedback"
  | "latest"
  | "seed";
export type Match = {
  id: string;
  lane: Lane;
  rank: number;
  kind?: string;
  path?: string;
  anchor?: string;
};
export type Pool = { posts: Post[]; matches: Match[] };
export type Topic = { question: string; lead: Lead; anchors: Post[] };
export type Ranked = { post: Post; score: number; fields: Field[] };
