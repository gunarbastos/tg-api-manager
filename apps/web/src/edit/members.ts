const rows =
  "get(name) getAll(name) has(name) entries() set(name,value) append(name,value) delete(name) clear() enable(name) disable(name) setAt(index,value) deleteAt(index) enableAt(index) disableAt(index)";
const temp = "get(key) has(key) entries() set(key,value) delete(key)";
const shared =
  temp + " name id getJson(key) setJson(key,value) enable(key) disable(key)";
export const members: Record<string, string> = {
  tgam: "request response error execution run local session variables workspace collection folder folders environment resolve(text) uuid() formatDate(pattern) expect(value) assert(condition,message?) test(name,callback)",
  "tgam.execution":
    "phase id location workspace workspaceId collection collectionId request requestId folders folderIds environment environmentId attempt",
  "tgam.request":
    "method url path base timeout verifyTLS headers params auth body outcome pass(reason?) fail(reason?) retry(reason?)",
  "tgam.request.body":
    "mode raw json() setRaw(text,options?) setText(text,options?) setXml(text,options?) setJson(value,options?) setForm(entries,options?) setHex(hex) hex file multipart form clear()",
  "tgam.request.auth":
    "mode source none() reset() bearer(token) basic(user,password) apiKey(name,value,where?) oauth(name)",
  "tgam.request.body.multipart":
    "rows() addText(key,value) move(from,to) remove(index) update(index,patch)",
  "tgam.request.body.form": rows,
  "tgam.request.headers": rows,
  "tgam.request.params": rows,
  "tgam.response":
    "status statusText ok url elapsed bytes body headers json() clone() hex(offset?,length?) truncated incomplete",
  "tgam.response.headers": "get(name) getAll(name) has(name) entries()",
  "tgam.error": "type code message elapsed",
  "tgam.test": "pass(name,message?) fail(name,message?)",
  "tgam.local": temp,
  "tgam.session": temp,
  "tgam.variables": "get(key) has(key) source(key)",
  "tgam.workspace": shared,
  "tgam.folder": shared + " parent",
  "tgam.collection": shared,
  "tgam.environment": shared,
  console:
    "debug(...args) log(...args) info(...args) warn(...args) error(...args)",
};
