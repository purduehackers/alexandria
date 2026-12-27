# Capturing conversations

There are two ways to add messages. The [Blood importer](../pkg/ingestion) takes a JSON array from a single Discord channel or thread. The [Vercel service](../deploy/vercel/README.md) follows selected channels over time and processes images. They share message IDs and database tables.

```mermaid
sequenceDiagram
    participant D as Discord
    participant I as Scheduled capture
    participant P as PostgreSQL
    participant E as Embedding worker
    I->>D: List selected channels and threads
    loop Each page
        I->>D: Read messages and attachment identities
        I->>P: Commit originals, references and extracted text together
    end
    opt Older message missing from page
        I->>D: Check that message individually
        D-->>I: Present, unavailable or confirmed deleted
        I->>P: Remove only confirmed deletions
    end
    loop Pending images within time budget
        I->>D: Refresh download URL
        I->>P: Attach recognized text to the original
    end
    E->>P: Find inputs without matching vectors
    E->>E: Encode the missing inputs
    E->>P: Insert vectors keyed by model and exact text
```

## Updates and omissions

The scheduled service starts new channels at their beginning. It revisits recent history and rotates through older messages to catch edits and deletions. It never treats a failed channel scan as an instruction to erase history. Removing a channel from the configuration stops further capture and leaves its existing rows in place.

The file importer accepts new messages and strictly newer edits. It leaves missing messages alone. A new export with unchanged timestamps can miss preview-only updates. Use scheduled reconciliation when those updates matter.

## Images and attribution

An attachment record identifies the message, the attachment field and the Discord attachment ID. Signed URLs expire. The scheduled service requests fresh metadata, reads SVG labels when available and uses English OCR for raster images and rendered drawings. It discards image bytes after processing. The importer records image identities but does not fetch the images.

A post can have no typed text and still be searchable through a screenshot, a forwarded message or a link preview. Use the passage kind and link to check the original. OCR can misread numbers and names. The person sharing a screenshot may be quoting somebody else.

The message scan, image queue and vector backlog advance independently. Check all three when a recent item appears to be missing.
