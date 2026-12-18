# ADR 0001 — Serveur accessible depuis une application Tauri

**Statut** : accepté

**Contexte** : le serveur doit pouvoir être utilisé depuis une application Rust Tauri, que le serveur soit distant (parc de machines) ou sur le poste de l'utilisateur.

**Décision** : le serveur reste un service HTTP/WebSocket autonome (REST `/api/v1`, WS `/ws/client`) avec jetons Bearer, sans cookies. L'application Tauri est un client mince :
1. serveur distant : elle vérifie `/api/v1/info`, puis affiche l'interface servie par ce serveur ;
2. serveur local : elle lance `node server/src/main.ts` en processus fils sur 127.0.0.1.

Le serveur accepte par défaut les origines des webviews Tauri (`tauri://localhost`, `http(s)://tauri.localhost`, `http://localhost:1420`). La fenêtre n'a que `core:default`.

**Conséquences** : un seul code serveur et une seule API pour navigateur et bureau ; pas de logique métier dans Rust côté client. Contrepartie : le mode local exige Node ≥ 22.18 sur le poste ; un binaire serveur autonome (sidecar empaqueté) pourra le remplacer plus tard.
