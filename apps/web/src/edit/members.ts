const rows =
  "get(name) getAll(name) has(name) entries() set(name,value) append(name,value) delete(name) clear() enable(name) disable(name) setAt(index,value) insert(index,name,value) move(from,to) renameAt(index,name) deleteAt(index) enableAt(index) disableAt(index)";
const temp =
  "get(key) has(key) entries() set(key,value) delete(key) setMany(values) toObject() deleteMany(keys) clear()";
const shared =
  temp +
  " name id getJson(key) setJson(key,value) setSecure(key,value) secure(key) enable(key) disable(key) enableMany(keys) disableMany(keys)";
export const members: Record<string, string> = {
  tgam: "database onChunk(direction,listener) send(request,options?) compress(format,input,options?) decompress(format,input,options?) cookies crypto jwt(options) presign(options) request result response error execution library(name,scope?) dataset(name,scope?) csv html xml date(input,options?) validate(value,schema,options?) validateAsync(value,schema,options?) package(name) run local personal session variables workspace collection folder folders environment resolve(value,options?) data random utf8 sleep(ms) uuid(version?,namespace?,name?) snowflake(options?) formatDate(pattern) expect(value,message?) assert(condition,message?) test(name,callback)",
  "tgam.crypto":
    "hash(algorithm,data,encoding?) digest(algorithm) hmac(algorithm,key,data,encoding?) sign(options,data) verify(options,data,signature) encrypt(options,data) decrypt(options,data)",
  "tgam.random":
    "seed(value) name(locale?) address(locale?) email(locale?) number(min?,max?) timestamp(min?,max?) boolean(probability?) string(length?,alphabet?)",
  "tgam.result":
    "text(name,value) json(name,value) table(name,rows,columns?) chart(name,chart) visualize(name,template,data)",
  "tgam.xml":
    "soap(source) validateSoap(source,schemas?) issueToken(target) requestedToken(source) soapParts(response) soapBody(source,replacement?) envelope(version,body,headers?) soapFaultReason(source) parse(source) parseAsync(source,options?) query(node,expression,namespaces?) serialize(node)",
  "tgam.html": "parse(source) fragment(source)",
  "tgam.csv": "parse(text,options?) stringify(rows,options?)",
  "tgam.data":
    "get(value,path,fallback?) merge(...values) groupBy(rows,key) query(value,path)",
  "tgam.uuid": "validate(id) version(id) parse(id) stringify(bytes)",
  "tgam.utf8": "encode(text) decode(bytes,options?) decoder(options?)",
  "tgam.execution":
    "phase id parentId iteration location workspace workspaceId collection collectionId request requestId folders folderIds environment environmentId attempt source testCount",
  "tgam.execution.source": "id name kind path",
  "tgam.database": "query(name,sql,params?)",
  "tgam.request":
    "method routing proxy(name) certificate(name) url protocol hostname port path segments setSegment(index,value,options?) pathParams fragment base description clone() size(redirect?) skip(reason?,options?) timeout decompress verifyTLS cookies headers params auth body outcome pass(reason?) fail(reason?) retry(reason?)",
  "tgam.request.pathParams":
    "entries() has(name) get(name) set(name,value,options?) unset(name)",
  "tgam.request.body":
    "mode raw json() graphql() setGraphql(query,variables?,operationName?) setRaw(text,options?) setText(text,options?) setXml(text,options?) setJson(value,options?) setForm(entries,options?) setHex(hex) hex file multipart form clear()",
  "tgam.request.auth":
    "mode source none() reset() bearer(token) basic(user,password) apiKey(name,value,where?) oauth(name,options?) status() refresh() jwt(options) aws(options) digest(options) oauth1(options) hawk(options) ntlm(options) negotiate(options) edgegrid(options)",
  "tgam.request.body.multipart":
    "rows() duplicate(index) addFile(key,name,value) replace(index,value,name?) addText(key,value) move(from,to) remove(index) update(index,patch)",
  "tgam.request.body.file":
    "available size readable name modified mime bytes(offset?,length?) text(offset?,length?)",
  "tgam.request.body.form": rows,
  "tgam.cookies": "jar",
  "tgam.cookies.jar":
    "get(url,name,path?) list(url) set(url,line) delete(url,name,path?) clear(url)",
  "tgam.request.cookies":
    "entries() get(name,occurrence?) set(name,value,occurrence?) append(name,value) delete(name,occurrence?)",
  "tgam.request.headers": rows,
  "tgam.request.params": rows,
  "tgam.response":
    "routing id responses range(offset?,length?,format?) read(format?) chunks(size?) encoding() decoded(format?,options?) size(redirect?) status statusInfo() statusText ok url elapsed bytes body headers cookies() media() disposition() json() jsonp() clone() hex(offset?,length?) truncated incomplete",
  "tgam.response.headers": "get(name) getAll(name) has(name) entries()",
  "tgam.error": "type code message elapsed",
  "tgam.test": "pass(name,message?) fail(name,message?) skip(name,reason?)",
  "tgam.local": temp,
  "tgam.personal": "has(key,scope) set(key,value,scope) delete(key,scope)",
  "tgam.session": temp,
  "tgam.variables":
    "get(key,scopes?) has(key,scopes?) source(key,scopes?) entries(scopes?) set(key,value) delete(key) history() changes()",
  "tgam.workspace": shared,
  "tgam.folder": shared + " parent",
  "tgam.collection": shared,
  "tgam.environment": shared,
  console:
    "debug(...args) log(...args) info(...args) warn(...args) error(...args)",
};
