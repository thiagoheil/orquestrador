#!/usr/bin/env python3
"""
Cliente de linha de comando para a API do Runrun.it (v1.0).

Autenticação via variáveis de ambiente:
    RUNRUNIT_APP_KEY
    RUNRUNIT_USER_TOKEN

Uso:
    python3 runrunit.py <comando> [opções]

Comandos:
    stages <board_id>                      Lista as etapas (stages) de um board
    tasks [--board_id ID] [--project_id ID] [--limit N]
                                            Lista tasks (com filtros opcionais)
    task <task_id>                         Mostra os detalhes de uma task
    create-task --project-id ID --title "..." --type-id ID [--responsible-id ID]
                                            Cria uma task nova
    comment <task_id> "texto do comentário" Cria um comentário numa task
    comments <task_id>                     Lista comentários de uma task
    move-task <task_id> <board_stage_id>   Move uma task para outra etapa
                                            (POST /tasks/:id/move — endpoint
                                            confirmado em teste real em 2026-07-17)

Todas as respostas são impressas em JSON no stdout.
"""

import json
import os
import sys
import urllib.error
import urllib.request

BASE_URL = "https://runrun.it/api/v1.0"


def _headers():
    app_key = os.environ.get("RUNRUNIT_APP_KEY")
    user_token = os.environ.get("RUNRUNIT_USER_TOKEN")
    if not app_key or not user_token:
        print(
            "Erro: defina as variáveis de ambiente RUNRUNIT_APP_KEY e "
            "RUNRUNIT_USER_TOKEN antes de rodar este script.",
            file=sys.stderr,
        )
        sys.exit(1)
    return {
        "App-Key": app_key,
        "User-Token": user_token,
        "Content-Type": "application/json",
    }


def _request(method, path, params=None, body=None):
    url = f"{BASE_URL}{path}"
    if params:
        query = "&".join(
            f"{k}={urllib.request.quote(str(v))}" for k, v in params.items() if v is not None
        )
        if query:
            url = f"{url}?{query}"

    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers=_headers())

    try:
        with urllib.request.urlopen(req) as resp:
            raw = resp.read()
            if not raw:
                return {"status": resp.status, "body": None}
            return {"status": resp.status, "body": json.loads(raw)}
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw.decode("utf-8", errors="replace")
        return {"status": e.code, "error": parsed}
    except urllib.error.URLError as e:
        return {"status": None, "error": str(e.reason)}


def cmd_stages(args):
    if len(args) < 1:
        print("Uso: stages <board_id>", file=sys.stderr)
        sys.exit(1)
    board_id = args[0]
    result = _request("GET", f"/boards/{board_id}/stages")
    print(json.dumps(result, indent=2, ensure_ascii=False))


def cmd_tasks(args):
    params = {}
    i = 0
    while i < len(args):
        if args[i] == "--board_id":
            params["board_id"] = args[i + 1]
            i += 2
        elif args[i] == "--project_id":
            params["project_id"] = args[i + 1]
            i += 2
        elif args[i] == "--limit":
            params["limit"] = args[i + 1]
            i += 2
        else:
            i += 1
    result = _request("GET", "/tasks", params=params)
    print(json.dumps(result, indent=2, ensure_ascii=False))


def cmd_task(args):
    if len(args) < 1:
        print("Uso: task <task_id>", file=sys.stderr)
        sys.exit(1)
    result = _request("GET", f"/tasks/{args[0]}")
    print(json.dumps(result, indent=2, ensure_ascii=False))


def cmd_create_task(args):
    opts = {}
    i = 0
    while i < len(args):
        if args[i] == "--project-id":
            opts["project_id"] = int(args[i + 1])
            i += 2
        elif args[i] == "--title":
            opts["title"] = args[i + 1]
            i += 2
        elif args[i] == "--type-id":
            opts["type_id"] = int(args[i + 1])
            i += 2
        elif args[i] == "--responsible-id":
            opts["responsible_id"] = args[i + 1]
            i += 2
        elif args[i] == "--desired-date":
            opts["desired_date"] = args[i + 1]
            i += 2
        else:
            i += 1

    missing = [k for k in ("project_id", "title", "type_id") if k not in opts]
    if missing:
        print(f"Faltam parâmetros obrigatórios: {missing}", file=sys.stderr)
        print(
            "Uso: create-task --project-id ID --title \"...\" --type-id ID "
            "[--responsible-id ID] [--desired-date ISO8601]",
            file=sys.stderr,
        )
        sys.exit(1)

    result = _request("POST", "/tasks", body={"task": opts})
    print(json.dumps(result, indent=2, ensure_ascii=False))


def cmd_comment(args):
    if len(args) < 2:
        print("Uso: comment <task_id> \"texto do comentário\"", file=sys.stderr)
        sys.exit(1)
    task_id, text = int(args[0]), args[1]
    result = _request("POST", "/comments", body={"task_id": task_id, "text": text})
    print(json.dumps(result, indent=2, ensure_ascii=False))


def cmd_comments(args):
    if len(args) < 1:
        print("Uso: comments <task_id>", file=sys.stderr)
        sys.exit(1)
    result = _request("GET", f"/tasks/{args[0]}/comments")
    print(json.dumps(result, indent=2, ensure_ascii=False))


def cmd_move_task(args):
    if len(args) < 2:
        print("Uso: move-task <task_id> <board_stage_id>", file=sys.stderr)
        sys.exit(1)
    task_id, board_stage_id = args[0], int(args[1])
    # Endpoint confirmado em teste real (2026-07-17): POST /tasks/:id/move
    # com body {"board_stage_id": X} retorna 200 e move o card de etapa.
    result = _request(
        "POST",
        f"/tasks/{task_id}/move",
        body={"board_stage_id": board_stage_id},
    )
    print(json.dumps(result, indent=2, ensure_ascii=False))


COMMANDS = {
    "stages": cmd_stages,
    "tasks": cmd_tasks,
    "task": cmd_task,
    "create-task": cmd_create_task,
    "comment": cmd_comment,
    "comments": cmd_comments,
    "move-task": cmd_move_task,
}


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in COMMANDS:
        print(__doc__)
        sys.exit(1)
    COMMANDS[sys.argv[1]](sys.argv[2:])


if __name__ == "__main__":
    main()
