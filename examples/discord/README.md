# Preview a Discord channel offline

Run this command from the project root with the compiled Alexandria CLI. It reads the synthetic fixture with the same parser used for import. It needs no database, Discord token, network connection or embedding model.

```sh
./alexandria preview 1200000000000000000 examples/discord/messages.json
```

```text
Channel 1200000000000000000
Messages 3 · Linked passages 8 · Attachments 2 · Images 2

Ada (@ada) · 2024-10-27T12:00:00.000000+00:00 · Message 1300000000000000001
  Packing list for the lantern workshop
  Embed title · Lantern checklist
  Embed description · Pack the copper tape.
  Embed footer · Saturday
  Embed author · Workshop team
  Embed field · Pickup
  Embed value · Room 14
  Attachments 1

@kai · 2024-10-27T12:02:00.000000+00:00 · Message 1300000000000000002
  Edited 2024-10-27T12:03:00.000000+00:00
  Reply to 1300000000000000001
  <@1100000000000000001> I'll bring the scissors.

Ada (@ada) · 2024-10-27T12:04:00.000000+00:00 · Message 1300000000000000003
  Forwarded from 1299999999999999999
  Forwarded text · We have spare LEDs.
  Forwarded embed title · Battery inventory
  Attachments 1
```

Preview keeps the export order and flattens line breaks and terminal controls for display. Each linked passage is a nonempty text field from an embed or forward. The attachment count includes files in forwarded snapshots. Images are a subset of that count.

## Import and search locally

To store the messages, use a local database with Alexandria’s migrations applied and a role that can write to the organizer tables.

```sh
./alexandria import 1200000000000000000 lanterns examples/discord/messages.json
./alexandria lexical 'copper tape'
./alexandria import 1200000000000000000 lanterns examples/discord/messages.json
```

On a fresh database, the first import writes three messages, eight linked passages and two image identities. The search term appears only in an embed description on the first message. The second message replies to it and the third forwards a snapshot. Replaying the file imports zero changes.

## Use your own export

Pass the channel ID, channel name and path to a UTF-8 JSON array from Discord’s GET /channels/{channel.id}/messages endpoint. Use one channel or thread per file. Snowflakes must be decimal strings. Keep the complete message objects, including the arrays for mentions, embeds and attachments. Only import content you have permission to store. Use a fresh database when trying a different export.

The entire file is processed in memory and written in one transaction. Duplicate IDs in a file and IDs belonging to a different channel in the file are rejected. Existing channel labels are preserved. Existing messages are updated only when the channel and author match and the incoming edit timestamp is strictly newer. This also skips preview-only changes on unedited messages. A partial export never deletes missing messages.

The importer retains searchable embed and forwarded text, author identity, timestamps, mentions, and reply or forward references. It records image attachment IDs by field path, without saving expiring attachment URLs or downloading files. It does not run OCR. A newer edit preserves OCR for unchanged image IDs at the same paths.
