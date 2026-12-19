---
title: Hima Animal Re-ID
emoji: 🐢
colorFrom: teal
colorTo: green
sdk: docker
app_port: 7860
---

# Hima: Individual Animal Re-ID (`BVRA/MegaDescriptor-L-384`)

Computes 1536-dimensional embeddings for **individual wildlife re-identification** (turtle facial scutes, dugong markings, coastal birds) stored in Supabase `pgvector` and matched via `match_individual_animal()`.

> **Does MegaDescriptor recognise trash?**
> **No.** `MegaDescriptor-L-384` is trained strictly for **individual animal matching** across wildlife datasets. Trash/litter classification (`plastic`, `fishing_net_or_line`, `cans_or_metal`, `glass`, `charcoal_or_food`) and initial species guessing are already handled live by **Gemini (`suggest` Edge Function)**.

## 3-Step Free Hugging Face Space Deploy

1. Go to https://huggingface.co/new-space → pick **Docker → Blank** and **CPU basic (free)**.
2. Upload these 4 files from `supabase/reid/`: `Dockerfile`, `requirements.txt`, `app.py`, `README.md`.
3. Once the Space status turns **Running**, copy its direct endpoint URL (`https://<your-username>-<space-name>.hf.space`) and add it in Supabase (**Edge Functions → Secrets**) as `REID_SPACE_URL`.
