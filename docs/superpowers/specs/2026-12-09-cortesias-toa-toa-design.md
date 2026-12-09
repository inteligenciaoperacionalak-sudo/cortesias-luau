# Cortesias Tôa Tôa — desenho (09/12/2026)

## Por quê

Hoje existe um sistema só para o Luau (cortesias com link de cadastro, ingresso com QR e portaria). A diretoria quer um
sistema da casa, **Cortesias Tôa Tôa**, onde cada evento que usa cortesias é criado e configurado por uma tela, sem
programação. O **Cortesias Luau é o primeiro evento** desse sistema e **não pode mudar para quem já recebeu**: links já
enviados, ingressos com QR, PINs e listas seguem funcionando.

## Objetivos

1. Botão **Criar evento** com abas de configuração; tudo que hoje é fixo no código do Luau vira configuração do evento.
2. Cada evento tem status **Ativo**, **Acontecendo** ou **Inativo**.
3. Cada evento tem **os seus usuários**; um usuário pode ser **ligado** ao login de um usuário de outro evento para usar o
   mesmo PIN ("usuários da casa").
4. O Luau vira o evento nº 1 com a configuração exata de hoje; o comportamento dele não muda.

## Não objetivos

- Não muda o fluxo do convidado (link → documento → cadastro → ingresso com QR) nem o da portaria (QR / lista / impressão).
- Não cria pagamento online, venda de ingresso, nem mensagens automáticas (WhatsApp continua "abrir com a mensagem pronta").
- Não unifica a base de pessoas entre empresas: é uma base só da Tôa Tôa.

## Anti-objetivos (seria fracasso mesmo funcionando)

- Qualquer link ou QR já enviado do Luau parar de funcionar, mudar de endereço ou mudar de tipo/valor.
- Algum PIN atual do Luau deixar de entrar.
- O Luau de sexta 11/12 ser afetado: **nada vai ao ar antes do sábado 12/12 depois das 8h** (quando a semana do Luau vira).
- O convidado ver informação interna (ex.: horário em que a taxa deixa de ser cobrada).

## Restrições (do que já existe)

- Supabase projeto `cotacoes-compras` (`wughmiprdbycsmkjsslj`), função Edge `luau` (Deno, `verify_jwt=false`), site
  estático no GitHub Pages (`inteligenciaoperacionalak-sudo/cortesias-luau`), sem build (HTML + JS puros).
- Tabelas atuais: `lu_luaus` (uma linha por edição/semana), `lu_pessoas` (base de pessoas por CPF/RG), `lu_links`
  (token de 8 letras, `origem` palco/hugo/admin, `tipo` premium/normal/camarote), `lu_cadastros` (inclui `entrada_token`
  de 16 letras usado no QR `LUAU-TOA:<código>`), `lu_log`; PINs em `config` (`lu_pin_<perfil>` = sha256("luau:<perfil>:<pin>")),
  e `config` com `lu_taxa_normal`, `lu_cota_palco`, `lu_cota_colab`, `lu_taxa_ate`; PIN do setor de compras em `config.admin_pin`.
- Regras do Luau hoje no código: Luau toda sexta; a "semana" vai de sábado 8h a sábado 8h; fechamento por demanda
  (aguardando → não compareceu, pessoas → inativas); links do palco vencem sábado 8h, do coordenador/admin sábado 5h;
  palco tem 2 abas com cota semanal (Sorteio = Vip Premium 25; Colaboradores = Taxa de serviço 15); coordenador gera
  Premium/Camarote/Taxa sem cota e opera a portaria; observação obrigatória no cadastro exceto links do palco; taxa R$ 50
  cobrada só até 23:30; alerta "palco repetido" (2+ sorteios em 8 edições) e "hugo recorrente".

## Abordagens consideradas

- **A) Transformar o sistema atual (escolhida).** Mesmo Supabase, mesmo site. Luau vira evento 1, dados atuais passam a
  pertencer a ele, constantes viram configuração. Único caminho em que o Luau é de fato um evento configurável como os
  outros. Risco: mexe no motor em uso → construir à parte e trocar no sábado 12/12.
- B) Sistema novo ao lado, Luau intocado e só "linkado". Mais seguro, mas o Luau não seria configurável e seriam dois
  sistemas para manter. Contraria "o Luau faz parte de algo maior".
- C) Novo agora, migrar o Luau depois. Faz o trabalho duas vezes.

## Decisões da diretoria

- Abordagem A.
- Usuários **por evento**; opção de **ligar** a um usuário de outro evento para reaproveitar o PIN.
- "Criar evento" abre **abas**; configura horário do evento, se tem open bar e quando termina, quais usuários e o que cada
  um tem, quais tipos de cortesia, a frequência.
- Informação de horário da taxa é **interna** (não aparece para o convidado).
- Vip Camarote: grátis, libera direto; só coordenador e administrativo geram.

## Desenho

### Conceitos

- **Evento**: Cortesias Luau, e os próximos. Tem configuração (abaixo) e status manual Ativo/Inativo.
- **Edição**: uma noite do evento. Evento semanal tem uma edição por semana (é o que hoje é `lu_luaus`); evento de data
  única tem uma edição só.
- **Status exibido**: *Inativo* (desligado à mão: não gera link, cadastro e portaria bloqueados); *Ativo* (funcionando);
  *Acontecendo* = Ativo e agora está dentro da janela da noite da edição (do início do evento até o fechamento) — calculado,
  não clicado. *(Decisão do builder, ver "Perguntas em aberto".)*
- **Tipo de cortesia** (por evento): código interno, nome, cor do selo, valor da taxa (0 = grátis), "cobra a taxa só até o
  fim do open bar" (sim/não). Luau: `premium` Vip Premium grátis; `camarote` Vip Camarote grátis; `normal` Taxa de serviço
  R$ 50, só até o fim do open bar.
- **Usuário** (por evento): código interno, nome na tela, login (PIN), e o que pode fazer:
  - **Abas de geração**: lista de {rótulo da aba, tipo de cortesia, cota (por edição; vazio = sem cota), pede observação no
    cadastro (sim/não), texto da mensagem do WhatsApp, vencimento do link (dia/hora relativos ao fechamento)}.
    Palco = [Sorteio: premium, cota 25, sem observação] + [Colaboradores: normal, cota 15, sem observação].
    Coordenador = [Vip Premium], [Vip Camarote], [Taxa de serviço], sem cota, com observação.
  - **Ver a lista**: não / resumida (só nome, tipo e status, como o coordenador hoje) / completa.
  - **Opera a portaria**: sim/não.
  - **Administra o evento** (painel do evento): sim/não.
  - **Alerta de repetição**: avisar no painel quando a mesma pessoa recebe cortesia deste usuário N vezes nas últimas M edições
    (Luau: palco 2 em 8 só para o Sorteio; coordenador 2 em 8).
- **Login**: PIN guardado com hash. Vários usuários (de eventos diferentes) podem apontar para o mesmo login → um PIN só.
  Ao entrar, a pessoa vê os eventos em que tem usuário e escolhe.
- **Administração da casa**: quem cria e edita eventos. *(Decisão do builder: o login do Administrativo atual do Luau, e o
  PIN do setor de compras continua sendo o que cria/troca PINs, como hoje.)*

### Abas do "Criar / editar evento"

1. **Geral** — nome, status (Ativo/Inativo), frequência: *toda semana* (dia da semana do evento) ou *data única* (data).
2. **Horários** — hora de início; fechamento da edição (dia + hora após o evento; Luau: sábado 8h, quando abre a próxima
   semana); tem open bar? até que horas (Luau: 23:30).
3. **Tipos de cortesia** — lista editável (nome, cor, taxa, "só até o fim do open bar").
4. **Usuários** — lista editável: nome, PIN novo **ou** "ligar ao login de [usuário de outro evento]", abas de geração,
   lista, portaria, administra, alertas.
5. **Mensagens** — texto da mensagem do WhatsApp por aba (com variáveis: data, link, benefício) e textos do cadastro.
   *(Decisão do builder: pode ficar dentro de cada aba de geração do usuário em vez de aba própria.)*

Mudanças de configuração valem dali para frente; links e cadastros já feitos guardam tipo e valor da taxa (como hoje
`taxa_valor`).

### Dados (migração aditiva)

- Novas tabelas: `ct_eventos` (configuração geral + horários), `ct_tipos` (por evento), `ct_usuarios` (por evento, com
  `login_id` e permissões em JSON), `ct_logins` (nome, hash do PIN, prefixo do hash para compatibilidade).
- Tabelas atuais ganham `evento_id` (preenchido com o Luau): `lu_luaus` (= edições), `lu_links`, `lu_cadastros`, `lu_log`.
  `lu_pessoas` continua única (base da casa). Restrições `origem in (palco,hugo,admin)` e `tipo in (...)` saem; a validação
  passa a ser pela configuração do evento.
- **Compatibilidade**: códigos de usuário do Luau continuam `palco`, `hugo`, `portaria`, `admin`; tipos continuam `premium`,
  `normal`, `camarote`; os PINs migram com o mesmo hash (o login guarda o prefixo `luau:<perfil>:`) → nenhum PIN muda.
  Tokens de link (8) e de entrada (16) continuam únicos no sistema todo → `cadastro.html?c=…` e o QR `LUAU-TOA:…` seguem
  valendo. Eventos novos usam QR `TOA:<código>`; a portaria aceita os dois.

### Telas

- `index.html` → **Cortesias Tôa Tôa**: entrar com PIN → escolher evento → telas do usuário naquele evento.
- Tela **Distribuir** (generaliza Palco e Coordenador): uma aba por "aba de geração" do usuário, com cota, copiar link,
  WhatsApp e QR; mais "Lista" e "Abrir a portaria" se o usuário tiver.
- **Portaria** (igual à de hoje, por evento).
- **Painel do evento** (o painel de hoje, por evento) e **Eventos** (lista + Criar/editar, para a administração da casa).
- `palco.html`, `hugo.html`, `portaria.html`, `painel.html` continuam existindo e levam para a tela nova já no Luau, com o
  mesmo PIN salvo no aparelho (ninguém precisa digitar de novo nem trocar o link salvo).
- `cadastro.html` e `ingresso.html` mantêm o endereço. A recuperação do ingresso (documento + nascimento) procura em todos
  os eventos ativos e mostra os ingressos da pessoa.

### Corte (como vai ao ar sem afetar o Luau)

1. Até sexta: construir em branch separado; criar as tabelas novas (aditivo, não afeta nada); nova função `cortesias`
   publicada ao lado da `luau` (a `luau` segue atendendo o site atual).
2. Testar a função nova contra uma cópia dos dados do Luau (evento de teste) e um evento de teste de data única.
3. Sábado 12/12 após 8h: rodar a migração (preencher `evento_id`, criar o evento Luau e os usuários/PINs), publicar o
   site novo (merge na `main`), conferir: link antigo abre, QR antigo lê, os 4 PINs entram, painel mostra o histórico.
4. A função `luau` fica no ar por algumas semanas respondendo como antes (rede de segurança) e depois é desligada.

## Deixado para o builder

Nomes de tabelas/colunas, formato do JSON de permissões, divisão em arquivos, layout das abas, como mostrar a escolha de
evento, testes. Manter o estilo atual (comum.css/comum.js, português, sem dependências externas).

## Decisões do builder após a revisão (a diretoria pode corrigir)

1. **Função antiga `luau` depois do corte**: vira só um repasse para a função nova (mesmas rotas, mesma resposta), sem lógica
   própria nem `tick()`. Assim páginas antigas em cache continuam funcionando e não existem dois motores escrevendo nas
   mesmas tabelas. Volta atrás = publicar de novo a versão atual da `luau` e o site anterior (guardados com tag no git).
2. **Login**: como hoje — escolhe o evento, escolhe o usuário (botão "Palco", "Coordenador"...) e digita o PIN. O hash continua
   com o prefixo do usuário. Usuário ligado a outro: o login é o mesmo, então o PIN salvo no aparelho já entra nos eventos
   ligados e a tela mostra "seus eventos" para trocar. PINs continuam únicos na casa (hoje já são únicos entre perfis).
3. **Status ativo/inativo da pessoa**: passa a ser **por evento**, calculado (ativa no evento = tem cadastro na edição atual);
   o campo atual de `lu_pessoas` deixa de mandar em regra nenhuma (hoje já é só informativo).
4. **PINs**: criar ou trocar PIN continua exigindo o PIN do setor de compras, como hoje. A **administração da casa** (login do
   Administrativo do Luau) entra como administradora em todos os eventos automaticamente.
5. **Evento de data única**: a edição abre para links quando o evento é criado como Ativo; fecha no "fechamento" configurado
   (aguardando → não compareceu) e o evento passa sozinho a **Inativo**.

## Base de pessoas (decisão da diretoria)

- O administrador da casa é o **diretor** e **vê tudo**: base inteira, todos os eventos, todo o histórico.
- *(Decisão do builder)* Se um evento novo tiver um usuário com "administra o evento" que não seja o diretor, ele vê só as
  pessoas e o histórico do próprio evento.
