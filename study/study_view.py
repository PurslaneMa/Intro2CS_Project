from pathlib import Path
import base64,json,numpy as np
p=Path('Naiwa.html')
s=p.read_text(encoding='utf8')
s=s.replace('i===10','i===18').replace("buffers[4+$('stage').selectedIndex]","buffers[([6,7].includes($('scene').selectedIndex)?10+4*($('scene').selectedIndex-6):4)+$('stage').selectedIndex]")
s=s.replace('if(scene>=5)', 'if(scene==5||scene>=8)').replace('noise[scene-5]', 'noise[scene==5?0:scene-7]')
s=s.replace('col*=1.-cuts*.82*(.5+.5*cos(3.141593*t));',"""if(scene==6||scene==7){
 float width=.0075*max(.01,mix(10.526,ph.y,widthFix));
 float d=abs(ph.x-round(ph.x));
 float footprint=max(fwidth(ph.x),.0001);
 float coverage=clamp((min(d+.5*footprint,width)-max(d-.5*footprint,-width))/footprint,0.,1.);
 coverage=mix(coverage,clamp(2.*width,0.,1.),smoothstep(.55,1.25,footprint));
 col=mix(vec3(.96,.85,.66),vec3(.105,.18,.20),coverage*.95);
}else col*=1.-cuts*.82*(.5+.5*cos(3.141593*t));""")
s=s.replace('<option selected>卫星真彩色','<option>卫星真彩色').replace('<option>Gabor</option><option>随机球谐</option>', '<option selected>Gabor · 修订</option><option>随机球谐 · 修订</option><option>Gabor · 旧版</option><option>随机球谐 · 旧版</option>')
s=s.replace('随机波刻线','其他场景叠加随机波').replace('刻线使用已烘焙的模型坐标，独立于地图旋转。各阶段可单选。','修订版绑定自适应映射，使用下拉框对比四级相位。经度与映射开关仅影响地图和旧版。')
s=s.replace("phase:['waveSphere','waveSphereFit','waveSphereDense','waveSphereNonlinear'][$('stage').selectedIndex]","stage:$('stage').selectedIndex")
s=s.replace("if(!ready)return","if(!ready)return")
s=s.replace('<option>密度校准</option><option selected>非线性优化','<option selected>密度校准</option><option>非线性优化')
start=s.index('const raw=')+len('const raw=')
idx=s.rindex(',',start,s.index('let count=',start))
extra=[]
for key in ['gabor','harmonic']:
 for suffix in ['','Fit','Dense','Nonlinear']:
  x=np.load('study/'+key+'/field'+suffix+'-table.npy').astype('<f2')
  extra.append(base64.b64encode(x.tobytes()).decode())
with open('Study.html','w',encoding='utf8') as out:
 out.write(s[:idx]);out.write(','+json.dumps(extra)[1:-1]);out.write(s[idx:])
