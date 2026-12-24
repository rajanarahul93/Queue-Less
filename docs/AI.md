# Optional local AI (Ollama)

QueueLess works fully without AI. The assistant is off by default. When it is on, it runs **only against an Ollama server you control**: by default the same computer (`http://127.0.0.1:11434`). Nothing is sent to OpenAI, Google, Anthropic or any other cloud service.

## What it does

1. **Answers from your documents.** Add SOPs, fasting instructions, price lists and FAQs (paste text, or upload .txt/.md/.csv). Answers are grounded in those documents only and cite them as [1], [2]. When the answer isn't in your documents, it says so instead of guessing.
2. **Answers about your operations** (admins only), for example: "Which hour was busiest last week?", "Which service has the longest waits?", "How busy was each counter yesterday?". To answer, the model calls fixed read-only tools: summary, peak hours, service stats, counter utilisation, staff workload, and the daily series. The tools return aggregate numbers only, with no names or phones. The model cannot run SQL or commands and cannot change anything.

## Setup

1. Install Ollama from ollama.com. It is free and runs on Windows, macOS and Linux.
2. Pull a chat model and the embedding model:

   ```bash
   ollama pull llama3.2:3b
   ```

   ```bash
   ollama pull nomic-embed-text
   ```

3. In QueueLess, go to **Assistant** (admin) and turn on **Enable assistant**. The status card shows whether Ollama is reachable and which models are installed. You can choose different model names there.

| PC memory | Chat model |
|---|---|
| 8 GB or less | `qwen2.5:1.5b` or `llama3.2:1b` |
| 16 GB | `llama3.2:3b` (default) or `qwen2.5:3b` |
| 32 GB or more, or a GPU | `qwen2.5:7b` or `llama3.1:8b` |

The operations questions use tool calling, so pick a model that supports tools. All the models above do. Small models make more mistakes, so check important numbers against Analytics.

## Ollama on another machine

Set `OLLAMA_URL=http://<that-machine>:11434` for QueueLess, and on that machine start Ollama with `OLLAMA_HOST=0.0.0.0`. The status card shows a warning whenever the URL is not on this computer, because document text and questions then travel over your network. Ollama has no authentication, so never expose it to the internet.

## When Ollama is down

The rest of QueueLess is unaffected. The assistant shows "AI unavailable". If documents were added while embeddings were unavailable, search falls back to keyword matching.
