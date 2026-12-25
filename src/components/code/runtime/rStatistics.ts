import { parseR } from '../checks/rSyntax';
import type { RunPlan } from './plan';

// R numerical subset. Evaluate the parsed expressions inside the bounded Python WASI
// interpreter. No generated Python, dynamic evaluation, host paths or packages.
export function rInput(source: string, plan?: RunPlan, marker = '', trace = '', priority: string[] = []) {
  const links = [...plan?.bindings ?? []].map(([key, file]) => [...JSON.parse(key), file.name]);
  return JSON.stringify([plan?.entry.name ?? 'main.R', parseR(source, undefined, !!trace), links,
    Object.fromEntries(plan?.modules.map(file => [file.name, parseR(file.source, undefined, !!trace)]) ?? []), Object.fromEntries(plan?.data ?? []), marker, trace, priority]);
}

export const rStatistics = String.raw`
import sys, json, math, statistics as stats, operator, csv, ast, os
entry, source, paths, files, datasets, marker, trace, priority = json.load(sys.stdin)
links = {(a,b):c for a,b,c in paths}
limit = 100000
env = {'pi':[math.pi],'TRUE':[True],'FALSE':[False]}
ops = {'+':operator.add,'-':operator.sub,'*':operator.mul,'/':operator.truediv,
       '^':math.pow,'%%':operator.mod,'==':operator.eq,'!=':operator.ne,
       '<':operator.lt,'>':operator.gt,'<=':operator.le,'>=':operator.ge}
aggregates = {'sum':sum,'prod':math.prod,'mean':stats.mean,'sd':stats.stdev,
              'var':stats.variance,'median':stats.median,'min':min,'max':max,'length':len}
unary = {'abs':abs,'sqrt':math.sqrt,'floor':math.floor,'ceiling':math.ceil,'exp':math.exp,
         'log':math.log,'log10':math.log10,'sin':math.sin,'cos':math.cos,'tan':math.tan}
def check(ok, msg='Unsupported R syntax or arguments'):
    if not ok: raise ValueError(msg)
def bound(n):
    check(0 <= n <= limit,'Vector size limit')
    return n
def fmt(x):
    if isinstance(x,bool): return 'TRUE' if x else 'FALSE'
    if isinstance(x,float): return format(x,'.7g')
    return str(x)
def scalar(v):
    check(isinstance(v,list) and len(v)==1)
    return v[0]
def display(v):
    if isinstance(v,dict):
        print(' '.join(v))
        for i,row in enumerate(zip(*v.values())): print(i+1,*map(fmt,row))
    elif v is not None:
        print('[1]',*(json.dumps(x,ensure_ascii=False) if isinstance(x,str) else fmt(x) for x in v))
def sequence(a,b,step):
    check(step and (b-a)*step>=0)
    return [a+i*step for i in range(bound(1+math.floor((b-a)/step+1e-10)))]
def binary(op,a,b):
    if op==':':
        x,y=scalar(a),scalar(b)
        return sequence(x,y,1 if x<=y else -1)
    check(isinstance(a,list) and isinstance(b,list))
    if not a or not b: return []
    check(all(isinstance(x,(int,float)) for x in a+b) or op in ('==','!='),'Numeric operands required')
    n=bound(max(len(a),len(b)))
    if n%min(len(a),len(b)): print('Warning: longer object length is not a multiple of shorter object length',file=sys.stderr)
    return [ops[op](a[i%len(a)],b[i%len(b)]) for i in range(n)]
def call(file,name,args,kw):
    if name in functions:
        origin,line,params,body=functions[name]
        check(len(args)+len(kw)==len(params) and set(kw)<=set(params))
        local=dict(zip([k for k in params if k not in kw],args))
        local.update(kw)
        if marker: os.write(2,(marker+str(line)+'\t'+origin+'\t'+name[:96]).encode())
        try: return run(origin,body,False,local,name)
        finally:
            if marker: os.write(2,marker.encode())
    if name=='omi.data':
        check(not kw and len(args)==1 and scalar(args[0]) in datasets,'Literal project JSON path required')
        data=json.loads(datasets[scalar(args[0])])
        def vector(value):
            v=value if isinstance(value,list) else [value]
            check(v and all(type(x) in (str,int,float,bool) for x in v))
            bound(len(v))
            return v
        if isinstance(data,dict): return {k:vector(v) for k,v in data.items()}
        if isinstance(data,list) and data and isinstance(data[0],list):
            header=data[0]
            check(len(data)>1 and all(isinstance(k,str) and k for k in header) and len(set(header))==len(header))
            check(all(isinstance(row,list) and len(row)==len(header) for row in data))
            return {k:vector(list(v)) for k,v in zip(header,zip(*data[1:]))}
        return vector(data)
    if name=='data.frame':
        check(kw and not args and all(isinstance(v,list) and v for v in kw.values()))
        n=max(map(len,kw.values()))
        check(all(n%len(v)==0 for v in kw.values()))
        bound(n*len(kw))
        return {k:v*(n//len(v)) for k,v in kw.items()}
    if name=='write.csv':
        check(len(args)==1 and isinstance(args[0],dict) and set(kw)<= {'row.names'})
        writer=csv.writer(sys.stdout,lineterminator='\n')
        rows=scalar(kw.get('row.names',[True]))
        writer.writerow(([''] if rows else [])+list(args[0]))
        for i,row in enumerate(zip(*args[0].values())): writer.writerow(([i+1] if rows else [])+[format(v,'.15g') if type(v)==float else fmt(v) for v in row])
        return
    if name=='cat':
        check(set(kw)<= {'sep'})
        print(scalar(kw.get('sep',[' '])).join(fmt(x) for a in args for x in a),end='')
        return
    check(not kw)
    if name=='c':
        bound(sum(map(len,args)))
        return [v for a in args for v in a]
    check(args)
    v=args[0]
    if name=='source':
        check(len(args)==1 and (file,scalar(v)) in links,'Only literal project source paths are allowed')
        path=links[file,scalar(v)]
        run(path,files[path],False,env)
        return
    if name=='print' and len(args)==1: display(v); return
    if name=='seq' and len(args) in (2,3):
        a,b=scalar(v),scalar(args[1])
        return sequence(a,b,scalar(args[2]) if len(args)==3 else (1 if a<=b else -1))
    if name=='rep' and len(args)==2:
        n=scalar(args[1]); check(type(n)==int and n>=0); bound(len(v)*n); return v*n
    if name=='round' and len(args)<=2: return [round(x,scalar(args[1]) if len(args)>1 else 0) for x in v]
    if name in ('cor','cov') and len(args)==2: return [(stats.correlation if name=='cor' else stats.covariance)(v,args[1])]
    if name in ('sum','prod','max','min') and len(args)>1: v=call(file,'c',args,{})
    else: check(len(args)==1)
    if name in aggregates: return [aggregates[name](v)]
    if name in unary: return [unary[name](x) for x in v]
    if name=='as.numeric': return [float(x) for x in v]
    if name=='sort': return sorted(v)
    if name=='rev': return v[::-1]
    if name=='unique': return list(dict.fromkeys(v))
    raise ValueError('Unsupported R function: '+name)

functions={}
class Returned(Exception): pass
def evaluate(file,expr,local):
    kind,key,*rest=expr
    if kind=='value': return [key]
    if kind=='string': return [ast.literal_eval(key)]
    if kind=='var':
        check(key in local or key in env,'Unknown R object: '+key)
        return local.get(key,env.get(key))
    if kind=='op': return binary(key,evaluate(file,rest[0],local),evaluate(file,rest[1],local))
    if kind=='field':
        v=evaluate(file,key,local)
        check(isinstance(v,dict) and rest[0] in v)
        return v[rest[0]]
    if kind=='index':
        v=evaluate(file,key,local)
        ids=evaluate(file,rest[0],local)
        check(isinstance(v,list))
        if all(type(i)==bool for i in ids) and len(ids)==len(v): return [x for x,ok in zip(v,ids) if ok]
        check(all(type(i)==int and 1<=i<=len(v) for i in ids),'Positive indices required')
        return [v[i-1] for i in ids]
    if kind=='call':
        args,kw=[],{}
        for label,child in rest[0]:
            if key in ('source','omi.data'): check(child[0]=='string','Literal source paths required')
            value=evaluate(file,child,local)
            if label:
                check(label not in kw);kw[label]=value
            else: args.append(value)
        if key=='return' and local is not env and len(args)==1: raise Returned(args[0])
        return call(file,key,args,kw)
    raise ValueError('Unsupported R expression')
stack=[]
recorded=0
def snapshot(local):
    global recorded
    if trace=='record' and (stack[-1]['file']!=entry or recorded>=200): return
    scalars,objects=[],[]
    budget=48
    def simple(x):
        if isinstance(x,str): return x[:128]
        if isinstance(x,(int,float)) and (not math.isfinite(x) or abs(x)>9007199254740991): return fmt(x)[:128]
        return x
    def vector(v):
        nonlocal budget
        n=min(len(v),8,budget)
        budget-=n
        return dict(kind='list',items=[[str(i+1),simple(v[i])] for i in range(n)],cut=n<len(v))
    for k in dict.fromkeys(priority+list(local)+list(env)):
        if len(k)>96: continue
        v=local.get(k,env.get(k))
        if v is None: continue
        if isinstance(v,list) and len(v)==1:
            if len(scalars)<40: scalars.append([k,simple(v[0])])
        elif len(objects)<12 and budget:
            if isinstance(v,list): tree=vector(v)
            else:
                items=[]
                for column,values in v.items():
                    if not budget or len(items)>=8: break
                    if len(column)>96: continue
                    budget-=1
                    items.append([column,simple(values[0]) if len(values)==1 else vector(values)])
                tree=dict(kind='table',items=items,cut=len(items)<len(v))
            objects.append([k,tree])
    if trace=='record':
        recorded+=1
        values=' · '.join(k+' = '+json.dumps(v,ensure_ascii=False) for k,v in scalars)
        print('@omi:'+str(stack[-1]['line'])+':'+values[:200])
    else:
        point=dict(stack=stack[-32:][::-1],locals=scalars,objects=objects)
        row=json.dumps(point,ensure_ascii=False,separators=(',',':'))
        if len(row)>16000: row=json.dumps(dict(stack=point['stack'][:8],locals=scalars[:8]),ensure_ascii=False)
        os.write(2,('@omi:'+row).encode())
def run(file,rows,echo=True,local=env,name='<source>'):
    if not trace: return runRows(file,rows,echo,local)
    stack.append(dict(file=file,name=name[:96],line=1))
    try: return runRows(file,rows,echo,local)
    finally: stack.pop()
def runRows(file,rows,echo,local):
    value=None
    for expr in rows:
        if trace:
            _,line,expr=expr
            stack[-1]['line']=line
            snapshot(local)
        if expr[0]=='set':
            _,key,item=expr
            if item[0]=='fn':
                check(local is env)
                env.pop(key,None)
                functions[key]=(file,item[1],item[2],item[3])
                continue
            if local is env and item[0]=='var' and item[1] in functions:
                env.pop(key,None)
                functions[key]=functions[item[1]]
                continue
            value=evaluate(file,item,local)
            check(value is not None)
            if local is env: functions.pop(key,None)
            local[key]=value
        else:
            try: value=evaluate(file,expr,local)
            except Returned as result: return result.args[0]
            if echo: display(value)
    return value
try: run(entry,source)
except Exception as error:
    print('R: '+str(error),file=sys.stderr)
    sys.exit(1)
`;
