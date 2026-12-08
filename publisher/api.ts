export async function api(path:string,body?:object){
  const r=await fetch('/api/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  const data=await r.json();if(!r.ok)throw Error(data.error||'Ошибка запроса');return data;
}
