# TGAM スクリプトリファレンス · ja-JP

[English](scripting-en-US.md) · [Português](scripting-pt-BR.md)

Postman または Requestly 向けに保存済みのコードを変換するには、エクスポートのオプションでスクリプト変換を有効にします。レビュー画面で出力用のコピーを編集できます。[変換対応表と例](script-conversion.md)をご覧ください。

## 初めての送信

自分で管理しているテスト用エンドポイントに送る POST リクエストを開きます。JSON ボディをそのまま返し、ID も返すエンドポイントを使用してください。ボディの形式を JSON に設定し、**スクリプト** を開いて次の送信前スクリプトを追加します。

```js
const req = tgam.request;
req.headers.set("X-Debug", "yes");
req.body.setJson({ name: "Book", trace: tgam.run.trace });
console.log(req.method, req.url);
```

このポストレスポンススクリプトを追加してください。Ctrl/Cmd+Enterを押して送信し、結果を確認してください。レスポンスフィールドはご利用のエンドポイントに合わせて調整してください。

```js
if (tgam.error) {
  console.warn(tgam.error.type, tgam.error.message);
  return;
}
const data = tgam.response.json();
tgam.test("Created a book", () => {
  tgam.expect(tgam.response.status).toBe(200);
  tgam.expect(JSON.parse(data.body).name).toBe("Book");
});
tgam.session.set("productId", data.id);
```

## 実行の仕組み

どちらのフェーズも、**ワークスペース → コレクション → 外側から内側へのフォルダ順に処理 → リクエスト**という手順で進みます。リクエストでは現在のドラフトが使用されます。親フォルダの変更内容は先に保存してください。ソースフォルダを展開して内容を確認するか、**開く**を選択してください。親フォルダのチェックを外すと、そのフェーズでのスクリプト実行が省略されます。子フォルダでは、ソースフォルダで**有効**に設定されていない限り、スクリプトが再び実行されます。空のスクリプトは何もしません。**送信**ボタンの横にある矢印をクリックすると、**スクリプトなしで送信**することもできます。セッション置換機能は引き続き利用可能です。ドラフトの開閉や保存、復元を行っても、スクリプトは実行されません。

各スクリプトは `tgam` と `console` を使い、厳格モードで実行されます。トップレベルの `return` はその本体の実行を終了します。宣言はスクリプト内だけで有効です。1 回の送信で両フェーズが同じインタープリターを使います。値や関数の共有には `tgam.run` を使います。返された Promise、非同期テスト、タイマーの完了後に次のスクリプトが始まります。未処理の拒否はフェーズを中断します。ネットワーク、パッケージ、ブラウザー、Node、Tauri、ファイル、プロセス、OS 環境には直接アクセスできません。

`tgam.execution`は読み取り専用です。`id`は送信処理を識別するための識別子です。`phase`は`"pre-request"`、`"pre-transmission"`（SOAP）、`"post-response"`のいずれかです。`location`はサーバーでは`"server"`、デスクトップまたはローカルコネクターでは`"desktop"`になります。`workspace`、`collection`、`request`、`environment`はそれぞれ名前を表し、それらのIDは`workspaceId`、`collectionId`、`requestId`、`environmentId`です。選択されていない項目や保存されていないリクエストIDは`null`になります。`folders`および`folderIds`は外側から順に並んだ配列です。

## リクエスト

`tgam.request`は、継承された設定やテンプレートから開始されます。これらを変更できるのはリクエスト送信前のみです。変更内容はその後の送信処理に反映されます。TGAMは変数を解決し、その後認証処理を行います。レスポンス送信後には、プライベートなプレースホルダーがマスクされた形でテンプレートが提供されます。生成された認証情報や転送ヘッダー、リダイレクト処理などは再現されません。

| 財産        | 読んで課題を割り当てなさい。                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `method`    | GET、QUERY、POST、PUT、PATCH、DELETE、HEAD、OPTIONS。入力値はすべて大文字で記入してください。                                                                             |
| `url`       | クエリやフラグメントを含む完全なテンプレートです。アサインメントによって順序付けられたパラメータが更新されますが、フラグメント自体は送信されません。                      |
| `base`      | クエリやフラグメントの前のURL。代入処理によってパラメータは保持される。                                                                                                   |
| `path`      | `/`で始まるパスで、クエリやフラグメントが含まれていない場合。境界が不明確な場合は、事前に明示的なHTTP(S)のベースパスを設定するか、`{{host}}/path`として指定してください。 |
| `timeout`   | HTTP用に使用される、1から3600までの整数値で表される秒数。                                                                                                                 |
| `verifyTLS` | このターゲットに対するブール値です。Falseの場合、警告が表示されます。TLSのインストールは引き続き別途行われます。                                                          |

### ヘッダー、パラメータ、およびフォーム行

`tgam.request.headers`、`tgam.request.params`、または`tgam.request.body.form`を使用してください。ヘッダー名は大文字小文字を区別しませんが、パラメータやフォームのキーは大文字小文字を区別します。重複する値も元の順序を保持します。値を変更すると`undefined`が返されます。フォームの行を編集すると「Formモード」に切り替わります。

| 方法                                                                            | 行動                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get(name)`, `getAll(name)`, `has(name)`                                        | 有効な値の最初のもの、または未定義の値、有効な値の配列、あるいはその有無を示すブール値です。クエリ専用においては、`null`は単純な`?flag`を意味し、`""`は`?flag=`を意味します。                        |
| `entries()`                                                                     | 無効な行を含むすべての行のコピー。各行には 0 から始まる `index`、`key`、`value`、`enabled`、`description` と、任意のメタデータ `bare`、`raw`、`suppress` が含まれます。                              |
| `set(name, value)`, `append(name, value)`                                       | 最初の位置にあるすべてのマッチを置き換えるか、末尾に新しい行を追加します。文字列はそのまま保持されます。その他のJSON値はコンパクトなテキストに変換されます。nullを受け入れるのはパラメータのみです。 |
| `delete(name)`, `clear()`                                                       | 無効なものを含め、すべてのマッチや行を削除してください。                                                                                                                                             |
| `enable(name)`, `disable(name)`                                                 | 一致するすべての行を切り替えます。                                                                                                                                                                   |
| `setAt(index, value)`, `deleteAt(index)`, `enableAt(index)`, `disableAt(index)` | 1行を編集すると、無効なインデックスが原因でエラーが発生する。挿入や削除の後は、対応する位置を再度読み取る必要がある。                                                                                |

```js
const r = tgam.request;
r.method = "QUERY";
r.params.append("tag", "São Paulo");
r.params.append("tag", "books");
r.params.set("debug", null);
r.headers.set("Content-Type", "application/json");
r.body.setJson({ limit: 2 });
```

### ボディ

`tgam.request.body.mode`は`None`、`JSON`、`Text`、`XML`、`Form`、`Multipart`、または`Binary`のいずれかを返します。`raw`はテキスト、エンコードされたデータ、または空文字列を返します。`json()`は新しい値を解析するか、エラーを発生させます。テキストやFormの場合は、**Content-Type**を明示的に設定する必要があります（QUERY時も同様です）。以下のすべてのセッターは`undefined`を返し、最後にオプションとして`{ resolve: false }`を指定することで、文字列そのままを送信することができます。デフォルトでは、一度だけ`{{name}}`が代用されます。

- `setJson(value, options?)`はJSON値をシリアライズします。`setText(text, options?)`および`setXml(text, options?)`は、それぞれ対応するテキストモードを選択します。
- `setRaw(text, options?)`はJSON、XML、Textなどをそのまま保持するか、あるいはText形式を選択します。意図的に不正なデータを送信する際に使用できます。
- `setForm([[key, value], ...], options?)`は、URLエンコードされたフォームデータを順序付けられた文字列のペアに置き換えます。`form`は上記で説明した各種メソッドをサポートしています。
- `clear()`メソッドを使用すると`None`が選択され、データ本体は送信されません。

### 認証

`tgam.request.auth.mode`および`source`は、選択された項目とその出所を示します。以下のプリリクエストメソッドは`undefined`を返します。`none()`を使用すると生成される認証情報が無効になります。`reset()`を使用すると初期の選択状態に戻ります。`bearer(token)`、`basic(user, password)`、`apiKey(name, value, where?)`は`"{{password}}"`のような参照情報を含む文字列を受け取ります。`where`にはデフォルトで`"header"`を、または`"query"`を使用できます。生成された認証情報は、条件に合致する行を置き換えます。匿名でテストを行う場合は、`Authorization`ヘッダーを別途削除する必要があります。

`oauth(name)`は、既に存在する名前付き設定を選択します。そのクライアントおよび環境に対して認証情報を確認し、認可処理を行います。プロバイダー設定については、保存されている値が使用されます。TGAMは、リフレッシュ処理やリクエスト前の確認手続きを処理しますが、確認処理を行ってもスクリプトは再実行されません。認可情報、リフレッシュトークン、クライアントシークレットを取得する機能は利用できません。

## 変数

検索の優先順位は **ローカル → セッション → 個人設定 → 選択された環境 → リクエスト → 内側フォルダーから外側フォルダーへ → コレクション → ワークスペース** です。共有設定が無効になっている行はスキップされます。`tgam.resolve(text)` は1回の置換処理を行います。値が欠落している場合や個人設定で非公開に設定されている場合はエラーが発生します。ただし、ホスト側では送信するテンプレート内で個人設定の参照を置換することは可能です。

| オブジェクト                                                           | 方法と使用寿命                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tgam.variables`                                                       | `get(key)`は、該当する値を返すか、定義されていない場合は`undefined`を返します。`has(key)`はプライベートな参照も含めてチェックします。`source(key)`は、該当するスコープ名を返すか、定義されていない場合は`undefined`を返します。`entries()`は、該当するキー、ソース、値、および共有オーナーの情報を返します。プライベートな値については`undefined`として扱われます。`set(key, value)`および`delete(key)`は、ローカルな範囲内でのみ効力を発揮します。                                                                                                                                                                                                             |
| `tgam.local`, `tgam.session`                                           | `get(key)`はそのキーのコピーを返すか、定義されていない場合は`undefined`を返します。`has(key)`はブール値を返します。`entries()`はキー/値のペアの配列を返します。`set(key, value)`はそのキーと値のJSONコピーを保存します。`delete(key)`はそのキーが存在したかどうかを返します。ローカル変数の有効期間は1回の「送信」操作までです。セッション変数は、そのワークスペースタブおよび環境に対してメモリ内に保持されます。環境を持たない場合も別途設定が可能です。JSONオブジェクトを使用して**「スクリプト → セッション変数」**で編集できます。内容を空にするには「クリア」→「適用」を行ってください。                                                                  |
| `tgam.workspace`, `tgam.collection`, `tgam.folder`, `tgam.environment` | 明示的に共有されたスコープには`name`と`id`が存在します。存在しないスコープの場合、その値は`null`になります。`tgam.folders`は最も外側にあるフォルダースコープから順にリストアップされます。`folder.parent`はそのフォルダーを含む親フォルダーを指しますが、親フォルダーが存在しない場合は`null`になります。                                                                                                                                                                                                                                                                                                                                                       |
| 各共有スコープ                                                         | `get(key)`は、有効な文字列を返すか、または`undefined`を返します。`has(key)`は、そのキーが有効かどうかを確認します。`entries()`は、すべてのデータをコピーして返します。`set(key, value)`は、指定されたキーに値を設定するか、既存の値をJSON形式に変換して置き換えます。`getJson(key)`は、そのキーに関連するデータをJSON形式に解析して返します。`setJson(key, value)`は常にデータをJSON形式に変換して保存します。`enable(key)`および`disable(key)`を使用するには、そのキーに対応するデータが既に存在している必要があります。`delete(key)`は、該当するデータが存在する場合にそれを削除します。これらのメソッドはすべて、操作が失敗した場合に`undefined`を返します。 |

```js
console.log(tgam.collection?.get("region"), tgam.environment?.get("region"));
tgam.local.set("page", 2);
tgam.request.params.set("page", "{{page}}");
```

空白文字を含まない、256文字までの有効な名前を使用してください。1つのスコープあたり最大500行、1つの値あたり最大65,536文字を使用できます。JSONでは、未定義な値、循環構造、関数、無限大の数値は含まれません。レスポンスから得られたデータには機密性がある場合があるため、ワークスペース内の全員がそれを確認すべき場合にのみ、共有スコープにデータを保存してください。

セッション処理および共有書き込みは、両方のフェーズが完了するまで段階的に行われる。HTTPエラー、転送障害、またはテストの失敗が発生しても、変更内容はコミットされることがある。コミット前にキャンセルされた場合、準備処理に失敗した場合、またはスクリプトで未処理の例外が発生した場合は、段階的に行われていた変更内容は破棄される。異なるキーへの同時書き込みは統合されるが、同じキーへの互換性のない書き込みはバッチ処理全体を拒否する。準備処理前にワークスペースの設定が変更された場合は、再度送信処理を行う必要がある。コミット中に接続が切断された場合は、再試行する前にデータを更新する必要がある。ターゲット側で既に受信されたリクエストは、元に戻すことはできない。

## レスポンスとエラー

`tgam.response`は、HTTP通信が開始される前や転送に失敗した場合には`null`となる。それ以外の場合、この読み取り専用のレスポンスには`status`（数値）、`statusText`、`ok`（200–299）、`url`（最終的なURL）、`elapsed`（HTTP通信にかかったミリ秒数）、`bytes`（データのバイトサイズ）、`body`（テキストデータ）、`headers`（書き込みが禁止されたヘッダーデータ）が含まれる。`json()`メソッドを使用するとこれらのデータをJSON形式に解析できるが、失敗する場合もある。`clone()`メソッドを使用すると、元のレスポンスデータをそのままコピーした編集可能な新しいレスポンスが作成される。この新しいレスポンスのヘッダーや本文、ステータスを更新しても、元のレスポンスデータはそのまま保持される。`bytes`や`elapsed`といったフィールドには、元のデータ転送時の値が記録されている。

```js
if (tgam.response) {
  const draft = tgam.response.clone();
  const value = draft.json();
  value.name = "Revised";
  draft.body = JSON.stringify(value);
  tgam.session.set("nextBody", draft.body);
}
```

次回のリクエスト前には、`tgam.request.body.setRaw(tgam.session.get("nextBody"), { resolve: false })`を使用してください。HTTP 4xxや5xxのエラーコードは正常な応答です。転送に失敗した場合は、`tgam.error.type`、`code`、`message`、`elapsed`の値を確認してください。エラーカテゴリには、タイムアウト、TLS、DNS、リダイレクト、制限、ポリシー、接続などが含まれます。コードは大文字で表記されており、`CONNECTION_REFUSED`と認識された場合も同様です。それ以外の場合、`tgam.error`の値は`null`になります。準備段階、認証処理、キャンセル処理で失敗した場合は、レスポンス送信の処理はスキップされます。

## リクエストの結果と再試行

このスクリプトでは、元のターゲットプレビューがUTF-8テキストとして扱われ、AuthorizationやSet-Cookieを含むすべてのレスポンスヘッダーも表示されます。表示内容のマスキング処理は別途行われます。クレデンシャル情報を格納するストレージには、まだスクリプトによる取得メソッドが用意されていません。使い捨て型のJWTを含むログインレスポンスの場合は、環境を選択して`tgam.environment.set("labJwt", tgam.response.json().token)`を使用することで、そのJWTの値全体を`{{labJwt}}`内で再利用できます。環境設定の値は共有されます。現在のタブ内でプライベートなワークフローを使用する場合は、代わりに`tgam.session.set("labJwt", token)`を使用してください。

| API                                                        | 反応後の行動                                                                                                                                                                                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tgam.request.outcome`                                     | 読み取り専用。初期値は、HTTPステータスコードが200〜299の場合は`"success"`、それ以外の場合や転送エラーが発生した場合は`"failure"`となる。データ転送前には未定義の状態である。                                              |
| `tgam.request.pass(reason?)`, `tgam.request.fail(reason?)` | リクエストの結果および、オプションで「Results」に表示される理由の文字列を設定します。`undefined`を返します。HTTPステータス`tgam.response.ok`、テスト名、変数コミットルールなどは引き続き独立した状態を保ちます。          |
| `tgam.request.retry(reason?)`                              | 現在の応答処理チェーンの後に、もう1回転送処理を明示的にスケジュールする。スケジュールに成功した場合はtrueを返す。2回目の再試行ではfalseを返し、警告をログに記録する。応答がない場合だけでは、自動的に再試行は行われない。 |
| `tgam.execution.attempt`                                   | 1回目の試みでは1回、再試行時には2回だった。                                                                                                                                                                               |

最後に受け入れられたディレクティブのみが有効となる。後で行われる試行の結果に関わらず、予定されていた再試行はキャンセルされる。現在の処理を終了するには`return`を使用する。未処理の例外が発生した場合、処理チェーン全体が中止される。再試行時には、リクエスト前に使用されたテンプレートが再利用され、参照先の値も再計算され、通常の認証処理が再度実行され、新しい結果が得られる。リクエスト前の処理は1回のみ実行される。インタプリタ`tgam.run`や変数の値は、両方の試行で共通して使用される。最終的に保存されるのは変更後の値のみである。レポートには最初のステータス、理由、実行時間、および発生したイベント情報がそのまま保持される。HTTPリクエストの開始時間および応答の送信時間は累積される。応答画面には最新の結果が表示される。各応答後の処理にはそれぞれ独自の締め切り時間が設定されている。書き込み処理を再試行すると、同じ副作用が再発する可能性がある。

```js
if (tgam.response?.status === 401) {
  const { message, token } = tgam.response.json();
  if (message === "token expired" && token && tgam.execution.attempt === 1) {
    tgam.local.set("loginToken", token);
    return tgam.request.retry("Use the replacement token");
  }
  tgam.request.fail(message);
}
```

この例では、リクエスト側がバーナー参照`{{loginToken}}`を使用し、ターゲット側が代替トークンを返すことを想定しています。[ローカル環境での401エラー処理の練習例](scripting-qa.md#two-different-401-responses)を参照してください。トークンを独立して取得することは行いません。

## テスト、出力結果、および制限値

`tgam.test.pass(name, message?)`または`tgam.test.fail(name, message?)`を使用すると、名前付きの結果を直接記録できます。どちらの引数も文字列です。`message`はオプションです。名前付きのコールバック内では、その引数を使って`pass(message?)`や`fail(message?)`を呼び出すことで、**同じテスト**をマークできます。これらのメソッドは`undefined`を返し、スクリプトの実行を中断しません。コールバックを早期に終了させたい場合は`return`を使用してください。失敗の方が成功よりも優先されます。コールバック内で未処理の例外が発生した場合も、そのテストは失敗とみなされます。テストに失敗しても、後続のテストや変数の更新は正常に行われます。

```js
tgam.test("Expected rejection", (result) => {
  if (tgam.response?.status === 422) return result.pass("Rejected as expected");
  result.fail("Expected HTTP 422");
});
```

`tgam.test(name, fn)`は同期または非同期のコールバックを実行し、次のテストを中断することなく、その結果が合格か不合格かを記録します。`tgam.assert(condition, message?)`は、条件が偽である場合に例外を発生させます。`tgam.expect(value)`は、条件が一致しない場合に例外を発生させ、それ以外の場合は`undefined`を返します。

- `toDeepEqual(expected)`および`notToDeepEqual(expected)`は、オブジェクトのキーの順序に関係なくJSON値を比較します。一方、配列の順序は重要です。
- `toHaveProperty(key)`は継承されたプロパティも含みます。`toBeOneOf(array)`はメンバーシップをチェックします。
- `toBe(expected)`は`Object.is`を使用します。`toEqual(expected)`はキーの順序も含めてJSONテキストを比較します。
- `toBeGreaterThan(number)`および`toBeLessThan(number)`は数値を比較します。
- `toContain(value)`は配列の要素やサブストリングが含まれているかを確認します。`toBeDefined()`は未定義の値を除外します。`toBeTruthy()`はJavaScriptにおける真偽値を判定します。

`tgam.formatDate("DD/MM/YYYY HH:mm:ss")`は、送信時のクライアントのタイムゾーンオフセットを考慮して日付時刻を形式化します。サポートされているトークンは`YYYY`、`MM`、`DD`、`HH`、`mm`、`ss`であり、句読点やスペースも使用可能です。

`console.log(...values)`, `info`, `debug`, `warn`, `error` はすべて「Results」に出力されます。エラーをログに記録しても、プログラムが異常終了することはありません。「Results」には、ソースコード、処理段階、実行時間、および関連する行情報が表示されます。各ソースコードの実行時間は、クライアント側での処理時間を示しています。処理段階および合計実行時間には、サーバー側での処理オーバーヘッドも含まれます。未処理のエラーが発生すると、その後の処理が中断されます。リクエスト前に例外が発生すると HTTP リクエスト自体が中止されます。レスポンス後に例外が発生しても、レスポンスデータ自体は正常に送信されます。ただし、処理中にワーカーが終了してしまうと、未処理のログデータが失われる可能性があります。

**設定 → 一般 → 各フェーズのスクリプトタイムアウト** のデフォルト値は5秒です（1〜3600秒の範囲）。各フェーズには、HTTPやOAuthの待機時間とは別に独自のメモリ使用量の制限が設けられています。**キャンセル** をすると、現在実行中の処理が中止されます。Wasmのメモリ使用量上限は64 MiB、JSのヒープメモリの上限は8–54 MiBであり、スタックや命令の使用制限によっても処理が早期に中止される場合があります。診断用の出力データにも制限があります。大量の入力データや拡張された変数、クローン処理などによってメモリが使い果たされることもあります。

Send上で実行されるスクリプトには、チームメイトによる変更を含め、追加の信頼確認プロンプトは表示されません。実際の認証情報を使用する前に、共有されたスクリプトや送信先を確認してください。スクリプトは、認証されたリクエストをリダイレクトしたり、レスポンスデータを共有したりすることができます。表示内容や履歴情報によっては、認証情報が漏洩していることが隠されてしまう場合もあります。スクリプトは、反映された秘密情報を含む元の送信先情報を受け取りますが、返された認証情報をログに記録したり保存したりすると、それが漏洩する可能性があります。絶対に秘密情報をコードやログに貼り付けないでください。履歴情報や下書き内容にはソースコードやレスポンスデータが保持される場合がありますが、レポートやセッション変数、ライブ機能などは決して復元されません。

## マルチパート形式とバイナリ形式

順序どおりのコピーを取得するには `tgam.request.body.multipart.rows()` を使います。ファイル行には送信開始時の `file.available` とバイト単位の `file.size` が含まれます。ローカルファイルはデスクトップまたはローカルコネクターで選択します。既定ではアップロードのみです。選択したファイルで **スクリプトに読み取りを許可** を有効にすると、`name`、`mime`、`modified`（Unix エポックからのナノ秒）、`bytes(offset?, length?)`、UTF-8 の `text(offset?, length?)` を使用できます。位置と長さはバイト単位です。アップロードストリームを監視するにはすべての添付ファイルの読み取り許可が必要です。スクリプトは任意のパスを開いたり元のファイルを変更したりできません。

送信前にマルチパートオブジェクトで `addText(key, value)`、`addFile(key, name, value)`、`replace(index, value, name?)`、`move(from, to)`、`duplicate(index)`、`remove(index)`、`update(index, patch)` を使用できます。どの実行場所でもファイルデータにはテキストまたは `Uint8Array` を渡せます。インデックスは 0 から始まります。キー、有効状態、テキスト、ヘッダー、ファイル名、コンテンツタイプを変更できます。名前またはタイプを省略するには null を指定します。選択したファイルを複製すると、スクリプトでバイト列を読み込まずに選択を再利用します。

```js
const parts = tgam.request.body.multipart;
parts.addText("tag", "review");
parts.update(0, { value: "revised" });
```

バイナリデータの場合、`tgam.request.body.file`にはファイルのメタデータが格納されているか、または`null`になっています。内包されている16進数データは`tgam.request.body.hex`を使って読み取ることができます。また、送信するバイトデータを置き換えるには`setHex("00 ff")`を使用してください。空白文字は無視され、変数の展開も行われません。生のテキストデータへのアクセス方法では、バイナリデータやマルチパートデータは読み取ることができません。

応答を受け取った後、`tgam.response.hex(offset = 0, length = 32)`を使用すると、最初の2MiB範囲内のバイトデータが小文字の16進数形式で読み取れる。プレビュー範囲を超えるとエラーが発生する。`truncated`は部分データのプレビューを意味し、`incomplete`はダウンロード自体が完了していないことを示す。プレビューデータが部分的な場合も`json()`関数を使用するとエラーが発生する。HTTPエラーであっても、応答後の処理フェーズには到達する。ターゲットシステムは、このプレビューデータにファイル内容や認証情報を含めることがあるが、これらをログに記録したり共有したりするべきではない。再試行を行う場合も、同じファイルを再利用するが、安全に再試行できない場合は処理を中止する。

```js
const r = tgam.response;
if (r && r.bytes >= 4) {
  tgam.test("ZIP signature", () => tgam.expect(r.hex(0, 4)).toBe("504b0304"));
}
```

## エディタおよびJSONコメント

スクリプトでは、Ctrl+Spaceを使用するとローカルな提案が表示され、TGAM名にマウスを合わせると署名情報が表示されます。ヘルプ情報は、「設定」→「一般」→「言語」で指定されたスクリプト言語に従っています。アクティブなフェーズ、継承されたソース、無効になっている行などが提案内容に影響を与えます。診断機能ではコードは実行されません。行番号が表示されている場合は、そのリンクを利用してください。これは実行時にソースコードを参照するためのものです。

**「送信前にJSON内のコメントを削除する」**オプションが有効になっている場合、TGAMはプリリクエストスクリプトや変数置換処理の前に、実行用コピーから`//`や`/* … */`といったコメントを削除します。`tgam.request.body.raw`はその処理後のコピーを取得します。引用符で囲まれたURLテキストや文字列内のコメントマーカーはそのまま保持されます。エディタや保存されたデータ、履歴情報も元のテンプレートの内容を維持します。スクリプトでは`setRaw`メソッドを使って意図的に不正な形式のテキストを送信することも可能です。スクリプトによってデータが変更された後でも、TGAMは再度コメントを削除しません。文字列内のコメントをそのまま確認したい場合は、この機能を無効にしてください。これらのルールはQUERYにも適用されます。

## 実行とスキップ

`tgam.execution.source` は実行元の `kind`、`id`、`name`、外側からの `path` を返します。`tgam.execution.testCount` は実行元の呼び出しごとに、直接記録した結果とスキップを含む開始済みのテストを数えます。`tgam.test.skip(name, reason?)` はスキップとして記録します。非同期テスト内の拒否はそのテストだけを失敗にします。

`await tgam.sleep(ms)`、`setTimeout`、`setInterval`、`setImmediate` を使用できます。解除には `clearTimeout`、`clearInterval`、`clearImmediate` を使います。待機時間はフェーズの制限に含まれます。繰り返しタイマーは解除してください。実行予定の処理がない状態で返された Promise が未決のまま残るとフェーズは失敗します。

`tgam.request.skip(reason?)` は送信前の処理全体を終了します。HTTP 通信と送信後の処理を省き、準備済みの変数変更を反映します。`tgam.request.skip(reason?, { rollback: true })` を呼ぶと変更を破棄します。

## リクエスト編集とレスポンスの確認

- `tgam.request.description` は Markdown の説明です。`protocol`（コロンなし）、`hostname`、`port`（文字列）、`fragment`（# なし）を個別に読み書きできます。`{{host}}` の各部分を操作するには具体的な URL を指定します。ポートとフラグメントは空文字列で削除できます。
- `segments` は空の区切りと元のエンコードを保持します。`setSegment(index, value)` と `/users/{id}` 用の `pathParams.set("id", value)` は `{ encode: false }` に対応します。`pathParams` は `get`、`has`、`entries`、`unset` も提供します。
- ヘッダー、クエリ、フォームには `insert(index, name, value)`、`move(from, to)`、`renameAt(index, name)` を使います。添字は無効な行を含めて 0 から数えます。
- `tgam.request.cookies` は `entries()`、`get(name, occurrence?)`、`set(name, value, occurrence?)`、`append(name, value)`、`delete(name, occurrence?)` を提供します。有効なヘッダーで同名の項目を 0 から数えます。`tgam.response.cookies()` は Set-Cookie 行ごとに `raw` と `attributes` を保持します。自動保存と再送は Cookie ジャーが管理します。
- `tgam.response.id` は送信 ID、試行番号、0 から始まるリダイレクト位置を組み合わせます。`responses` は今回の試行の一覧です。レポートと履歴には再試行を含む ID が残ります。`statusInfo()` は受信した文言 `received` と標準名、説明、分類（`category`）を区別します。
- `media()` は宣言された `mime`、`charset`、`suffix`、`params` と検出した `format` を区別します。`disposition()` は `raw`、`type`、`params`、`filename`、`extended`、`decoded`、ダウンロード名の候補 `suggested` を返します。`jsonp()` はプレビューが完全な場合にコードを実行せず `{ callback, data }` を返します。

## 変数とデータ変換

スコープ名または ID の配列で検索順を指定できます。`tgam.variables.entries` には第 1 引数、`tgam.variables.get`、`has`、`source` には第 2 引数として渡します。`tgam.resolve(value, { scopes, preserveUnresolved: true })` は JSON コピーの文字列を 1 回置換し、キーと未定義または非公開の参照を保持します。`tgam.variables.history()` は再試行を含む変更履歴、`changes()` は送信開始時との差分です。

書き込み可能なスコープで `toObject()`、`setMany(object)`、`deleteMany(names)`、`clear()` を使用できます。一括削除は無効な行も対象です。共有スコープは `enableMany(names)` と `disableMany(names)` にも対応します。

```js
const { query, get, merge, groupBy } = tgam.data;
const rows = query(tgam.response.json(), "$.orders[?@.total >= 10]");
const byRegion = groupBy(rows, "shipping.region");
const first = get(byRegion, ["BR", 0], {});
tgam.run.order = merge(first, { reviewed: true });
```

`tgam.data.query(value, "$.orders[?@.total >= 10]")` は一覧を返します。`query` は名前、添字、ワイルドカード、子孫、和集合、スライス、比較や存在判定、`!`、`&&`、`||` のフィルターに対応します。未対応の構文はエラーになります。`tgam.data.get` はドット区切りのパスまたはキーの配列を受け取ります。`merge` はオブジェクトを再帰的に結合し、配列は置換します。`groupBy` はパスまたは関数で分類します。

`tgam.utf8.encode(text)` はバイト列に変換します。`decode(bytes)` は不正な並びを置き換え、先頭の BOM を除去します。`{ fatal: true, ignoreBOM: true }` でエラーを発生させ、BOM を保持します。分割時は `const d = tgam.utf8.decoder(options)`、`d.decode(chunk, { stream: true })` を使い、最後に `d.decode()` を呼びます。

`tgam.uuid()` は必要に応じて v4 を生成します。1、4、6、7 を指定するか、v3 と v5 は `tgam.uuid(5, namespace, name)` の形式を使います。`tgam.uuid` には `validate`、`version`、`parse`、`stringify` もあります。`tgam.snowflake({ node: 0, epoch: 1288834974657 })` は既定値の例です。結果は 10 進文字列のまま扱います。API またはデスクトップの同一インスタンスで連番を共有します。同じ起点を使う別インスタンスには異なるノード ID（0～1023）を指定してください。時計の逆行や 41 ビットの範囲外の時刻はエラーになります。

### スクリプトライブラリと比較

ワークスペース、コレクション、フォルダーの **スクリプト → スクリプトライブラリ** で名前を入力し、ライブラリを追加するか、ローカルの JS ファイルを読み込みます。作成元を保存するとコードを共有できます。リクエストから継承した定義を確認し、作成元を開けます。TGAM Native JSON では作成元と一緒に保存されます。スクリプトを除外するとライブラリも除外されます。

```js
// Library named orders
exports.total = (rows) => rows.reduce((sum, row) => sum + row.amount, 0);
```

```js
// Post-response
const orders = tgam.library("orders");
const rows = tgam.response.json();
tgam.expect(orders.total(rows), "Invoice").toBe(15);
```

最も近い定義が優先されます。`tgam.library("orders", "workspace")` または作成元の ID で別の定義を選べます。コードは送信ごとに初回使用時だけ読み込まれます。他のライブラリを利用でき、定数、クラス、非同期関数を公開できます。循環参照はエラーになります。`tgam` と `console` を使って同じサンドボックスで動作します。

`toMatchObject(expected)` は入れ子のプロパティを比較し、追加のキーを許可します。配列の順序と長さは一致する必要があります。`toHaveMembers(expected)` は順序を無視し、重複の回数も比較します。順序を比較するには `{ ordered: true }` を渡します。失敗時にはパス、期待値、実際の値、`tgam.expect(value, message)` の任意のメッセージを表示します。

**セキュア変数。** 共有スコープの `secure(key)` は有効状態を変えず既存の変数を変換します。`setSecure(key, value)` は有効なセキュア変数を作成または更新します。通常の変更保留、競合、ロールバックの規則が適用されます。共有変数にアクセスできるメンバーは値を読めます。通常の更新後もセキュアな保存形式を維持します。

送信前に `tgam.request.headers.set("X-Key", "{{vault:apiKey}}")` を使います。`tgam.resolve("{{vault:apiKey}}")` は参照をそのまま返します。応答後のリクエストではマスクされます。許可されたトークンを選択中の共有環境に保存するには、応答後に `tgam.environment.setSecure("apiKey", tgam.response.json().token)` を呼び出します。同期処理で、通常の競合とロールバックの規則が適用されます。メンバーは値を読めます。ログ、例、通常の変数への書き込みを確認してください。対話実行では共有値を引き続き読めます。個人の上書きは非公開です。MCP スクリプトには値を渡しません。対話実行時の応答後スクリプトには画面のマスク設定にかかわらず応答が渡されます。MCP スクリプトには保護された応答を渡します。他製品の Vault 呼び出しは手動で変換してください。

**データセット。** スクリプト → データセットで JSON 配列を編集するか、JSON または CSV を読み込みます。CSV の先頭行が列名です。ワークスペース、コレクション、フォルダーを保存してください。`tgam.dataset(name, scope?)` はライブラリと同じ順序で検索し、再試行を含む送信中に編集できる配列を返します。保存済みのデータには影響しません。ネイティブ形式のエクスポートにはスクリプトを除外しない限りデータセットも含まれます。

`tgam.csv.parse(text, options)` と `tgam.csv.stringify(rows, options)` の既定はコンマと二重引用符です。`headers: false` で位置指定の配列を使用できます。`separator` と `quote` で形式を変更できます。読み込み時に `convert(value, key, index)` 関数を渡さない限り文字列のまま保持します。エラーには行番号が表示されます。

**テストデータ。** `tgam.random` または再現可能な `tgam.random.seed(value)` を使います。`name(locale?)`、`address(locale?)`、`email(locale?)` には en-US、pt-BR、ja-JP を指定できます。`number(min, max)` は両端を含む整数、`timestamp(min, max)` はエポックからのミリ秒を返します。`boolean(probability)`、`string(length, alphabet)` もテストデータ用です。

`tgam.resolve` では `{{$uuid}}`、`{{$snowflake}}`、`{{$name}}`、`{{$address}}`、`{{$email}}`、`{{$number}}`、`{{$timestamp}}`、`{{$boolean}}`、`{{$string}}` が出現するたびに値を生成します。既存の変数が優先され、スコープを明示した場合は生成しません。ヘッダーと本文で同じ値を使うには、`tgam.local.set` で一度保存し、両方からそのキーを参照します。

**名前付きの結果。** `tgam.result.text(name, text)` は文字列をそのまま表示し、`tgam.result.json(name, value)` は展開可能なツリーと生の JSON を表示します。結果は呼び出し時点の値を保持し、実行元、フェーズ、試行番号とともに「結果」に表示されます。ログと同じ出力制限と保持期間が適用されます。元のレスポンスを表示すると認証情報が露出する場合があります。

`tgam.result.table(name, rows, columns?)` はオブジェクトのキーから列を決定します。キーまたは `{ key, label }` の配列で順序と見出しを指定できます。配列形式の各行には値ごとに列が必要です。見出しで並べ替え、行の絞り込み、セルのクリックでコピーができます。元のデータは変化しません。上限は 128 列、50,000 セルです。

```js
tgam.result.chart("Duration", {
  type: "line",
  labels: ["A", "B", "C"],
  unit: "ms",
  series: [{ name: "Search", values: [20, null, 0] }],
});
```

`line`、`bar`、`scatter`（数値ラベル）、`pie`（非負の 1 系列、最大 100 ラベル）を指定できます。各系列にはラベルごとに数値または欠測を示す `null` が必要です。最大 16 系列、合計 4096 個まで指定できます。

**HTTP サイズ。** `tgam.request.size()` と `tgam.response.size()` を使います。`headers`、`body`、`total` はそれぞれ `bytes` と `accuracy`（`exact`、`estimated`、`unavailable`）を持ちます。取得できない場合は `null` です。ヘッダーには開始行も含みます。送信前の推定値は表示中のテンプレートに基づき、置換、認証、マルチパート処理で変化します。送信後は今回の試行のリダイレクト番号を 0 から指定できます。省略時は最後の応答です。サーバーでは解析時に空白が失われるためヘッダーサイズは推定値です。

レスポンスでは宣言された長さ（`declared`）、デコード前の受信バイト数、`incomplete`、`decoded`、`ratio` を確認できます。プレビュー制限は計測値に影響しません。圧縮された応答の展開後のサイズと比率は、`decoded()` が成功するまで利用できません。

**HTML。** `tgam.html.parse(source)` は文書を、`tgam.html.fragment(source)` は断片を解析します。外部リソースの取得や埋め込み JavaScript の実行は行いません。`find(css)` で最初の一致、`all(css)` ですべての一致を取得します。タグ、ID、クラス、属性、子孫、直接の子、カンマ区切りに対応し、それ以外の構文はエラーになります。`tag` を読み取り、`text` や `html` を編集できます。属性には `get(name)`、`set(name, value)`、`delete(name)` が使えます。`remove()` でノードを削除し、`serialize()` で HTML を出力します。解析時に不完全な HTML が修復される場合があります。

## 追加リクエストとデータ処理

どちらのフェーズでも `await tgam.send(target, options)` を呼び出せます。保存済みリクエストは一意の名前または ID で指定します。`{ scripts: false }` を指定すると、有効なスクリプトも実行しません。単発のリクエストには HTTP URL、`{ method: "QUERY", url, headers, body }` のような定義、または編集可能な `tgam.request.clone()` を渡します。単発の場合はフックを実行しません。呼び出しごとにレスポンスが返ります。通信失敗時は Promise が拒否されます。HTTP ステータスは別途確認します。

並列呼び出しには `Promise.all` を使います。設定 → 一般で同時実行数（1～5）とヒープ（8～54 MiB）を指定できます。ネストの上限は5階層です。呼び出し時間も親フェーズの制限に含まれ、キャンセルすると実行中の処理が停止します。再試行やロールバックで送信先の処理は取り消せません。`tgam.execution.parentId` が呼び出し元を示します。保存済みリクエストに `{ iteration: { index, count, row } }` を渡すと `tgam.execution.iteration` で参照できます。編集は一時的な行だけに反映されます。

**個人用変数。** `tgam.personal.has(key, scope)`、`tgam.personal.set(key, value, scope)`、`tgam.personal.delete(key, scope)` を使います。選択中の環境には `"environment"`、すべての環境の既定値には `"all"` を指定します。変更は確定まで保留されます。`{{token}}` で置換できます。平文を取得する関数はありません。

**GraphQL。** GraphQL 本文では操作、変数、操作名または JSON を編集します。`tgam.request.body.graphql()` と `tgam.request.body.setGraphql(query, variables, operationName)` を使用します。

**転送。** 送信前に `tgam.onChunk("download", listener)` または `tgam.onChunk("upload", listener)` を登録します。引数は `{ direction, bytes, done, error, attempt }` です。TGAM は Promise の完了を待ってから次へ進みます。false を返すと転送を中断します。リスナー内でバイト列を処理し、最後の通知で完了を確認します。リスナー内ではホスト操作を呼び出せません。保護された OAuth フローと送信専用ファイルではバイトへのアクセスが制限されます。

送信後、`tgam.response.range(offset, length, format)` で受信済みのバイト列を読みます。負の位置は末尾から数えます。大きな本文は `chunks(65536)` で順に読みます。`read(format)` にはダウンロードの完了が必要です。`"bytes"`、`"text"`、`"json"`、`"hex"`、`"base64"` から選びます。メモリ不足時は範囲を狭めます。データ URI はメディアタイプ、`";base64,"`、本文全体の Base64 を連結して作成します。

**圧縮。** ヘッダーで `Accept-Encoding` を設定します。既定値は identity です。ヘッダー画面または `tgam.request.decompress` でプレビューの展開を有効にできます。不完全、未対応、またはサイズ超過の場合、元のバイト列が保持されます。`tgam.response.encoding()` で宣言とシグネチャを比較し、`decoded(format)` で展開後、`read(format)` で元のデータを取得します。`tgam.compress(format, input, options)` と `tgam.decompress(format, input, options)` は文字列、バイト列、バイト列の配列を受け取ります。形式は `gzip`、`deflate`、`raw`、`br`、`zstd` です。`level` で圧縮レベル、`limit` で出力上限（最大 10 MiB）を指定します。

**日時。** `tgam.date(input, { format, zone, locale, disambiguation, keepLocalTime })` は Moment の値を返します。UTC、固定オフセット、IANA タイムゾーンに対応します。重複する時刻や存在しない時刻には `"earlier"` または `"later"` を指定します。元の値を保持するには計算前に複製します。

**SOAP。** 通信エラーは `tgam.error` で確認します。HTTP 応答に対して `tgam.xml.soap(tgam.response.body)` は `{ version, fault }` を返します。エンベロープが無効な場合は例外が発生します。障害には `code`、`subcodes`、`reason`、`role`、`node`、`detail` が含まれます。障害がなければ `fault` は `null` です。SOAP モードを維持するには `tgam.request.body.setRaw(xml)` を使います。

要素を包むには `tgam.xml.envelope("1.2", xml)`、本文の取得や置換には `tgam.xml.soapBody(source[, replacement])` を使います。送信直前のスクリプトは WS-Security の処理後に実行されます。`tgam.request.body.setRaw(xml)` で変更した XML は再署名されません。応答後は `tgam.response.soapDiagnostics` と `tgam.response.attachments` があれば確認できます。SOAP Fault は HTTP 200 でも失敗となります。想定した障害は `tgam.request.pass("expected fault")` で成功に変更できます。

スキーマ検証には `tgam.xml.validateSoap(source, schemas)` を使います。結果は `{ valid, errors }` です。XSD 文字列の配列を省略すると操作のスキーマが使われます。`await tgam.xml.issueToken("Issue token")` は指定した WS-Trust リクエストをスクリプトなしで送信します。`tgam.xml.requestedToken(source)` で発行された単一のトークンを取得できます。

**スキーマと XML。** `tgam.validate(value, schema, { draft, references })` は `{ valid, kind, errors }` を返します。`"04"`、`"06"`、`"07"`、`"2019-09"`、`"2020-12"` から選び、参照 URI にスキーマを割り当てます。XML には `tgam.xml.parse(source)`、`tgam.xml.query(node, xpath, namespaces)`、`tgam.xml.serialize(node)` を使います。ローカルで明示的に外部参照を取得するには `await tgam.validateAsync(value, schema, options)` または `await tgam.xml.parseAsync(source, options)` に `external: true` を指定します。`files` で URI に読み取り許可済みの添付ファイルを割り当てます。`maxResources` と `maxBytes` で制限します。XML の外部宣言は名前付きエンティティに限ります。サーバーはこれらの関数を通じて外部リソースを取得しません。

**実行場所。** デスクトップではローカルで実行します。ブラウザーでは **アカウント → 設定 → ワークスペース → データベース接続 → 実行場所 → ローカルコネクター** を選びます。インストール済みの TGAM Desktop を一度起動して `tgam-connect` プロトコルを登録し、ネイティブの確認画面でサイトを承認します。ペアリングはそのタブでのみ有効です。切断時または操作がない状態で 15 分経過すると終了します。各送信では、スクリプト、ネストした呼び出し、再試行、HTTP に同じ実行場所を使います。切断による自動再実行はありません。サーバーモードではデータベース呼び出しを実行すると例外が発生します。ローカル添付ファイル、プロキシ、クライアント証明書にはローカル実行が必要です。

**データベースプロファイル。** データベース接続でワークスペースを選び、プロファイル名、ドライバー、認証情報を設定して接続をテストします。既定では非公開です。共有すると接続定義が公開されます。メンバーごとに認証情報とファイルの選択をローカルの保管庫に保存します。各項目は、選択中の環境の個人設定、全環境の個人設定、接続定義の順に優先します。上書きを消すと再び継承します。テストデータを変更する場合は読み書きを有効にします。権限の合ったデータベースアカウントを使ってください。SQL Server の読み取り専用プロファイルには読み取り専用データベースが必要です。Oracle では実行端末に Oracle Client ライブラリが必要です。

`tgam.database.query(name, sql, params?)` に位置指定のスカラー値を渡します。PostgreSQL は `$1`、SQL Server は `@P1`、Oracle は `:1`、SQLite、MySQL/MariaDB、Firebird は `?` を使います。結果には `rows` と `affected` が含まれます。呼び出しごとに新しい接続を開きます。成功した書き込みは、その後スクリプトが失敗した場合や HTTP をスキップした場合にも残ります。テストデータの削除には別のクエリを実行してください。

```js
const result = tgam.database.query(
  "Orders",
  "SELECT id FROM orders WHERE id = $1",
  [42],
);
tgam.assert(result.rows.length === 1);
```

**ルーティング。** データベース接続でプロキシまたは証明書のプロファイルを作成します。認証で名前を選択するか、送信前に `tgam.request.proxy(name)` または `tgam.request.certificate(name)` を呼び出します。選択を解除するには `null` を渡します。システムプロキシは実行端末の環境変数を参照します。除外するドメインをカンマ区切りで入力します。プロキシのユーザー名とパスワードには `{{token}}` のような変数参照をそのまま指定できます。ローカルの PEM ペアまたは PKCS#12 バンドルを使用します。指定がなければ HTTPS のホスト名とポートで照合します。`tgam.response.routing?.proxy` の `used` と `bypassed` を確認できます。`certificate` には `subject`、`issuer`、`expires`、SHA-256 の `fingerprint` が含まれます。TLS の実装が証明書の送信を報告したかどうかは `presented` で確認します。

### 認証と署名

**認可**で方式を選ぶと JSON オプションが表示されます。シークレットには変数を使用してください。直接入力した鍵は項目とともに保存されます。リクエスト前スクリプトでも同じオプションを使用できます。最初に `const auth = tgam.request.auth` を定義します。

- `auth.oauth("Billing", { placement: "header", prefix: "Bearer" })` は今回の送信に適用されます。どちらのフェーズでも `auth.status()` で設定とトークンの状態を確認できます。`auth.refresh()` は一時的な上書きとは独立して、更新可能な個人の認可を更新します。
- `auth.jwt({ key: "{{jwtKey}}", claims: { sub: "42" }, expiresIn: 300 })` は変数の展開後に署名します。日時を明示するには `timestamps: false` を使用します。`tgam.jwt({ algorithm: "HS256", key: { personal: "jwtKey" } })` はトークンを返します。JWT は HMAC、RSA、RSA-PSS、ECDSA、EdDSA、明示的な `none` に対応します。
- `auth.aws(options)` は最終的なリクエストに署名します。URL に署名する場合は `placement: "query"` を指定します。`tgam.presign({ url, accessKey, secretKey, region, service, expires: 900 })` は送信せずに URL を返します。エンドポイントやプロキシが URL の認証情報を記録する場合があります。
- `auth.oauth1(options)` はヘッダー、クエリ、フォームに対応します。3 段階のフローでは、エディターで一時認証情報をリクエストし、認可 URL を開いて検証コードを交換します。閉じる前に発行されたトークンとシークレットを個人変数にコピーしてください。
- `auth.hawk(options)` は `payloadHash: true` に対応します。`auth.edgegrid(options)` は選択したヘッダーと POST 本文の先頭から最大 `maxBody` バイトに署名します。
- `auth.digest(options)` は自動的にネゴシエーションを行います。手動で署名するには `automatic: false` とチャレンジの各項目を指定します。`auth.ntlm(options)` は既定で NTLMv2 を使用します。NTLMv1 には `version: 1` を指定します。`current: true` は Windows のデスクトップまたはローカルコネクターで SSPI を使用します。`auth.negotiate(options)` はローカルの Kerberos を使用し、任意の `spn` を指定できます。Windows Negotiate で NTLM へのフォールバックを許可するには `ntlmFallback: true` を指定します。`kerberosOnly: true` が優先されます。チャレンジのやり取りはスクリプトの再試行に含まれません。

### 暗号処理

テキストまたは `Uint8Array` を使用します。`const c = tgam.crypto` を定義して `c.hash("SHA-256", data)`、`c.digest("SHA-256").update(a).update(b).finish("base64")`、`c.hmac("SHA-256", key, data)` を呼び出します。MD5、SHA-1、SHA-2、SHA-3 に対応します。出力形式には `hex`、`base64`、`base64url`、`bytes`、`text` があります。

RSA、RSA-PSS、ECDSA、EdDSA では PEM 鍵を使って `c.sign(options, data)` と `c.verify(options, data, signature)` を呼び出します。署名が一致しなければ偽を返し、鍵が無効な場合やアルゴリズムが未対応の場合は例外が発生します。`{ personal: "signingKey" }` のような鍵は API が解決し、保存された値をスクリプトに渡しません。

`const encrypted = c.encrypt({ key }, data)` は既定で AES-GCM を使用します。`c.decrypt({ key, iv: encrypted.iv, tag: encrypted.tag }, encrypted.data)` でバイト列を復元します。認証に失敗すると例外が発生します。`aad`、`keyEncoding`、`encoding`、AES-CBC、AES-CTR、RSA-OAEP に対応します。

### 対象 API の Cookie

**ヘッダー → Cookie マネージャー**で Cookie のインポート、編集、削除ができます。デバイスまたはリクエスト単位で自動処理を無効にできます。既定の保存期間はタブのセッション中です。永続化するとサインアウト後もこのブラウザープロファイルに残ります。Cookie はアカウント、ワークスペース、環境、実行ホストごとに分離されます。手動の Cookie ヘッダーが優先されます。リダイレクトや再試行のたびに適用条件を再評価します。

どちらのフェーズでも `const jar = tgam.cookies.jar` を定義すると、`jar.list(url)`、`jar.get(url, name, path)`、`jar.set(url, "id=42; Path=/; HttpOnly")`、`jar.delete(url, name, path)`、`jar.clear(url)` を呼び出せます。パスは省略可能です。スクリプトからは HttpOnly の Cookie にもアクセスでき、既定では元のリクエストのドメインに限定されます。マネージャーで指定したドメイン、または現在の保存先内のすべてのドメインへのアクセスも選べます。

### ワークスペースのパッケージ

**アカウント → 設定 → ワークスペース → パッケージ** で対象を選び、公開 npm パッケージを検索してバージョンを指定します。直接依存と間接依存、使用箇所、サイズを確認してから有効にします。バージョンをロックすると一括更新の対象から外れます。解除しても現在のバージョンは変わりません。マニフェストとロックファイルをまとめてインポートまたはエクスポートしたり、以前のリビジョンに戻したりできます。変更は次の送信から反映されます。

`is-odd` を追加すると、スクリプトやライブラリで `tgam.package("is-odd")(3)` を使えます。直接呼び出す `tgam.package(name)` の名前が動的な場合は全パッケージが読み込まれます。名前を文字列リテラルで指定するとダウンロード量を減らせます。送信前に両フェーズと継承元のスクリプトの依存関係を解決し、再試行でも同じバンドルを使います。デスクトップではハッシュで検証しキャッシュします。容量をゼロにするとキャッシュが無効になります。

インストールスクリプトを実行せずに JavaScript を準備します。パッケージから `tgam` やホストの API は使えません。同期関数に JSON 形式の引数を渡し、JSON 形式の値を返してください。ネイティブモジュール、DOM、Node の API が必要なパッケージは使えません。上限はバンドルごとに 4 MiB、ワークスペースごとに 16 MiB、送信ごとに 10 MiB です。

### スニペット、コンソール、視覚化

スクリプトエディターの **スニペット** でフェーズを選び、個人用または共有のスニペットを保存します。**挿入** でテキストをコピーします。`${1:value}` で編集可能なフィールドを作成し、Tab で次に進みます。後からスニペットを編集しても挿入済みのコードは変わりません。

**コンソール** には履歴とは別に、各リクエストタブで自分が送信した結果が表示されます。送信、リクエスト、環境、フェーズ、重大度で絞り込めます。コピーとエクスポートは絞り込み結果を対象とします。初期設定ではセッション中のみ保存されます。このデバイスに保存する場合は容量と保持期間を指定してください。出力に認証情報が含まれる場合があります。

どちらのフェーズでも `tgam.result.visualize("Order", "<p>{{id}}</p>", { id: "001" })` を使用できます。レスポンスの横の **視覚化** を開きます。テンプレートはフロントエンドのサンドボックスで実行され、Handlebars とインライン JavaScript は渡されたデータのみを `window.data` として受け取ります。外部リソースは初期設定でブロックされます。設定でこのデバイスの許可ドメインまたは制限なしを選択できます。外部スクリプトは視覚化データを読み取れます。
