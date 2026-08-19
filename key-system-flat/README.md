# Smooth Key System

Sistema completo de licencas (keys) com trava por HWID, painel de
administracao web e API para o seu programa validar a key do usuario.

- Formato das keys: `Smooth-ABCDEFGH123456` (prefixo + 14 caracteres)
- Painel web para **criar**, **restaurar HWID**, **banir/desbanir** e
  **excluir** keys
- API `/api/verify` para o SEU sistema validar a key + HWID do usuario
- Log de atividade por key (quem tentou usar, quando, de qual IP)
- Pronto para deploy no Railway com Postgres
- **Todos os arquivos ficam na raiz do projeto** (sem subpastas), para
  facilitar o upload direto pelo site do GitHub

---

## 1. Como funciona

1. Voce cria uma key no painel (ex.: `Smooth-ABCDEFGH123456`) e entrega
   ao cliente.
2. O programa do cliente (o "seu sistema") gera um **HWID** (um
   identificador da maquina) e chama `POST /api/verify` com a key e o HWID.
3. Na **primeira** verificacao, o servidor vincula aquele HWID a key
   automaticamente.
4. Nas proximas vezes, so libera acesso se o HWID bater com o que foi
   vinculado. Se o cliente tentar usar a mesma key em outra maquina, a
   API responde `hwid_mismatch` e bloqueia.
5. Se o cliente trocar de PC (formatou, trocou peca, etc.), voce usa o
   botao **"Restaurar HWID"** no painel para desvincular a key e ela
   pode ser ativada de novo em qualquer maquina.

---

## 2. Subindo os arquivos para o GitHub (sem terminal)

Como todos os arquivos ficam soltos na raiz (sem pasta), da pra subir
tudo direto pelo navegador:

1. Va no seu repositorio no site do GitHub
2. Clique em **Add file → Upload files**
3. Abra a pasta do projeto no seu computador e **selecione todos os
   arquivos** (Ctrl+A ou Cmd+A)
4. Arraste todos eles para a area de upload do GitHub
5. Role para baixo e clique em **Commit changes**

Pronto — o repositorio fica com `server.js`, `package.json`,
`index.html`, `app.js`, `style.css` etc. todos juntos na raiz.

> Se preferir usar o GitHub Desktop ou o terminal, tambem funciona
> normalmente (`git add .`, `git commit`, `git push`).

---

## 3. Deploy no Railway (passo a passo)

### Passo 1 — Conecte o repositorio
1. Acesse https://railway.app e faça login.
2. Clique em **New Project → Deploy from GitHub repo** e selecione o
   repositorio onde voce subiu os arquivos.
3. O Railway detecta automaticamente que e um projeto Node.js (via
   `package.json`) e usa `npm start` (`node server.js`).

### Passo 2 — Adicione o banco de dados Postgres
1. Na tela principal do **projeto** (visao geral com os cards dos
   servicos — nao dentro de um servico especifico), clique em
   **+ New → Database → Add PostgreSQL**.
2. Espere o card do Postgres ficar ativo.

### Passo 3 — Conecte o banco no serviço da aplicação
1. Clique no card do **serviço da sua aplicação** (não no Postgres).
2. Va em **Variables → New Variable**.
3. Digite o nome `DATABASE_URL`, clique em **Add Reference** e
   selecione **Postgres → DATABASE_URL**. Isso conecta automaticamente
   — não precisa digitar nada manualmente aqui.

### Passo 4 — Adicione as outras variáveis obrigatórias
Ainda na aba **Variables** do serviço da aplicação, adicione:

| Variavel        | Valor |
|-----------------|-------|
| `ADMIN_PASSWORD`| Uma senha forte — será a senha de login do painel |
| `JWT_SECRET`    | Uma string aleatória longa (gere com `openssl rand -hex 32` ou invente uma string grande e aleatória) |
| `KEY_PREFIX`    | `Smooth` (opcional — esse já é o padrão) |

Você não precisa configurar `PORT` — o Railway define automaticamente.

### Passo 5 — Deploy e domínio público
O Railway já faz o deploy automaticamente. Quando terminar, vá em
**Settings → Networking → Generate Domain** para gerar uma URL tipo:

```
https://seu-projeto.up.railway.app
```

Abra essa URL — vai aparecer a tela de login do painel. Use a senha
que você definiu em `ADMIN_PASSWORD`.

---

## 4. Integrando com o SEU sistema (o software do cliente)

Seu programa precisa chamar a API de verificação sempre que abrir (ou
periodicamente). Veja os exemplos prontos:

- `example-client.py` — Python
- `ExampleClient.cs` — C# / .NET

### Endpoint

```
POST https://seu-projeto.up.railway.app/api/verify
Content-Type: application/json

{
  "key": "Smooth-ABCDEFGH123456",
  "hwid": "identificador-unico-da-maquina"
}
```

### Respostas possíveis

| valid | reason           | Significado |
|-------|------------------|-------------|
| true  | —                | Key valida, libere o acesso |
| false | `key_not_found`  | Key não existe |
| false | `banned`         | Key banida |
| false | `expired`        | Key expirou |
| false | `hwid_mismatch`  | Key já vinculada a outro dispositivo |
| false | `missing_fields` | Faltou enviar `key` ou `hwid` |

**Importante:** gere o HWID a partir de algo estável na máquina (UUID
da placa-mãe, serial do disco, etc.) e, de preferência, aplique um
hash (SHA-256) nele antes de enviar — os exemplos já fazem isso.

---

## 5. Rotas da API (resumo)

Rotas publicas:
- `POST /api/verify` — usada pelo seu software (key + hwid)

Rotas do painel (exigem login / token JWT):
- `POST /api/auth/login` — login do admin, retorna token
- `GET /api/keys?q=` — lista/busca keys
- `POST /api/keys` — cria key `{ note, expires_in_days }`
- `POST /api/keys/:key/reset-hwid` — restaura (desvincula) o HWID
- `POST /api/keys/:key/ban` / `POST /api/keys/:key/unban`
- `DELETE /api/keys/:key` — exclui a key
- `GET /api/keys/:key/log` — histórico de eventos da key

---

## 6. Segurança — recomendações

- Use uma `ADMIN_PASSWORD` forte e um `JWT_SECRET` longo e aleatório.
- O painel é servido via HTTPS automaticamente pelo Railway — não
  compartilhe a URL do painel publicamente, só o endpoint `/api/verify`
  precisa ser conhecido pelo seu software.
- Os limites de requisições (`rate limit`) já estão configurados tanto
  no login quanto na verificação, para dificultar tentativas de força
  bruta.
- Apenas `index.html`, `app.js` e `style.css` são expostos publicamente
  pelo servidor — o código-fonte do backend (`server.js`) não fica
  acessível via navegador, mesmo estando na mesma pasta.
