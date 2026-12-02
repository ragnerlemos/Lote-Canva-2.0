# Lote Canva 2.0

App integrado ao Canva, criado com o Canva Apps SDK.

## Funcionalidades atuais

- Selecione um texto no design e adicione-o como marcador. É possível cadastrar vários marcadores.
- Cole uma frase por linha no campo de cada marcador; as frases substituem ocorrências em sequência.
- Escolha entre processar a página atual ou todas as páginas.
- Reordene campos arrastando-os, edite seus nomes e gerencie-os com botões de ícone.
- Cole frases em um rascunho global antes de escolher um marcador e atribua-as explicitamente ao campo desejado.
- Preencha os dados em uma tabela manual, importe XLSX/CSV/TSV ou copie células do Google Sheets e cole na tabela.
- Confira uma prévia aproximada dos textos substituídos, com navegação de páginas na parte inferior.
- Desfaça a última substituição feita pelo app, desde que os textos processados não tenham sido alterados depois.
- Ignora elementos bloqueados, formas, imagens e textos com `#` ou `@`.

## Limitação do Canva Apps SDK

O app roda dentro de um iframe no painel do Canva. Modais feitos pelo app
ocupam toda a área disponível a ele, mas não podem cobrir o editor hospedeiro.
O SDK público não fornece uma API para abrir um modal acima do editor inteiro.

O SDK atual não disponibiliza aos apps um seletor da galeria de fotos e vídeos
do Canva. Adicione a mídia no editor do Canva; depois, o app pode substituir os
marcadores de texto nas páginas.

O app não tem uma conexão OAuth configurada para ler planilhas diretamente nem
acesso ao seletor nativo de Planilhas do Canva. Para usar dados do Google
Sheets, copie o intervalo desejado e cole na tabela do app. A prévia representa
os textos e suas posições, mas não consegue reproduzir os estilos, imagens e
vídeos do editor.

O SDK também não oferece uma API para duplicar páginas com o vídeo/layout,
clonar um design ou escolher páginas para exportação programática.

## Desenvolvimento

Requisitos: Node.js 24 e npm 11.

```bash
npm install
npm start
```

O app fica disponível no painel de desenvolvimento do Canva através da URL exibida pelo CLI.
O ponto de entrada registra `prepareDesignEditor` de forma síncrona antes da renderização.

## Validação

```bash
npm run lint:check
npm test
npm run build
```

O comando oficial do Canva gera `dist/app.js` e `dist/messages_en.json`; a etapa
de verificação confirma o JSON e garante que o bundle fique abaixo de 5 MB.
