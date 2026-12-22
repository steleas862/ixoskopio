"""The app's own sound effects, made from scratch. python3 research/instruments/sounds.py → assets/sfx/*.wav"""
import numpy as np, wave, os
FS=48000; OUT=os.path.join(os.path.dirname(__file__),'../../assets/sfx'); os.makedirs(OUT,exist_ok=True); rng=np.random.default_rng(7)
T=lambda s: np.arange(int(s*FS))/FS
def bp(x,lo,hi):
    X=np.fft.rfft(x); f=np.fft.rfftfreq(len(x),1/FS); g=1/(1+(lo/np.maximum(f,1))**4)/(1+(f/hi)**4); return np.fft.irfft(X*g,len(x))
noise=lambda t: rng.standard_normal(len(t))
modes=lambda t,ms: sum(a*np.exp(-t/d)*np.sin(2*np.pi*f*t+p) for f,d,a,p in ms)
def at(total,parts):
    y=np.zeros(int(total*FS))
    for s,x in parts: i=int(s*FS); n=min(len(x),len(y)-i); y[i:i+n]+=x[:n]
    return y
def room(y,wet=.10,s=.16):
    n=int(s*FS); h=rng.standard_normal(n)*np.exp(-np.arange(n)/FS/(s/5)); h=bp(h,250,5200); h/=np.sqrt((h**2).sum()); w=np.fft.irfft(np.fft.rfft(y,len(y)+n)*np.fft.rfft(h,len(y)+n))[:len(y)]; return y+wet*w
def save(name,y,peak,tail=.004):
    y=y-y.mean(); n=int(tail*FS); y[-n:]*=np.linspace(1,0,n); y=np.tanh(1.2*y/np.abs(y).max())/np.tanh(1.2)*10**(peak/20)
    w=wave.open(f'{OUT}/{name}.wav','wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(FS); w.writeframes((y*32767).astype('<i2').tobytes()); w.close(); print(f'{name:8s} {len(y)/FS:.2f}s {peak} dB')
tick=lambda d=.0012,lo=1500,hi=9000: bp(noise(T(.03))*np.exp(-T(.03)/d),lo,hi)
# key: down is a soft, heavy thock, up is lighter and brighter
t=T(.12); save('down',room(.9*modes(t,[(142,.022,1,0),(318,.012,.55,.4),(910,.006,.35,0),(2350,.0035,.25,0)])+np.pad(tick(.0014,900,6000)*.10,(0,len(t)-1440)),.08),-13)
t=T(.09); save('up',room(modes(t,[(236,.012,.7,0),(620,.007,.5,0),(1840,.004,.4,.2),(4100,.0022,.22,0)])+np.pad(tick(.001,1800,9000)*.10,(0,len(t)-1440)),.07),-18)
# dial: a fine escapement tick, and the heavier stop
t=T(.035); save('tick',modes(t,[(3150,.0024,1,0),(5320,.0016,.6,.5),(1240,.004,.35,0)]),-24)
t=T(.13); save('stop',room(at(.13,[(0,modes(T(.12),[(210,.018,1,0),(740,.010,.7,0),(1980,.007,.5,0),(3650,.004,.35,0)])),(.013,.6*modes(T(.1),[(260,.012,1,0),(1450,.006,.7,0)]))]),.12),-15)
# lights coming up: a hum that settles, glass on top
t=T(.95); e=np.minimum(t/.35,1)**2*np.exp(-np.maximum(t-.35,0)/.17); ph=2*np.pi*np.cumsum(62+38*np.minimum(t/.4,1))/FS
save('wake',room(e*(np.sin(ph)+.45*np.sin(2*ph)+.22*np.sin(3*ph)+.12*np.sin(5*ph))+.10*np.exp(-np.maximum(t-.22,0)/.22)*np.minimum(t/.22,1)*(np.sin(2*np.pi*1568*t)+.6*np.sin(2*np.pi*2349*t)),.25,.4),-19,.05)
# zero found: two glass notes
bell=lambda f,s=.55: modes(T(s),[(f,.16,1,0),(2.01*f,.09,.32,0),(3.98*f,.035,.16,0),(5.4*f,.018,.08,0)])*np.minimum(T(s)/.002,1)
save('ready',room(at(.75,[(0,bell(1046.5)*.8),(.095,bell(1568))]),.25,.4),-20,.03)
# the phone found a live coil: short electric swell (100 Hz, as real coils hum)
t=T(.26); e=np.minimum(t/.05,1)*np.exp(-np.maximum(t-.07,0)/.055); save('live',e*(np.sin(2*np.pi*100*t)*.6+np.sin(2*np.pi*200*t)+.7*np.sin(2*np.pi*400*t+.4)+.35*np.sin(2*np.pi*800*t)+.14*np.sin(2*np.pi*1600*t)),-20,.02)
# plunger / contacts landing: two hits of steel. Short: the phone is still listening to the flow after it
hit=lambda k=1,s=.14: modes(T(s),[(118*k,.020,1,0),(287*k,.013,.8,.3),(1130*k,.009,.55,0),(2740*k,.006,.5,.2),(4630*k,.004,.35,0),(7200*k,.0025,.2,0)])
save('clack',room(at(.20,[(0,.35*hit(1.35)),(.017,hit())]),.10,.10),-9,.02)
save('contact',room(at(.22,[(0,hit(.72)),(.011,.75*hit(.95)),(.031,.25*hit(1.2))]),.12,.12),-8,.02)
# gas starting to run
t=T(.9); e=np.minimum(t/.10,1)**1.5*np.exp(-np.maximum(t-.14,0)/.24); g=bp(noise(t),700,3400)*.5+bp(noise(t),3500,9000)*np.exp(-t/.25); save('flow',e*g*(1+.25*np.sin(2*np.pi*11*t+2)),-19,.05)
# it works / it doesn't
save('good',room(at(.9,[(0,bell(784)*.7),(.09,bell(1174.7)*.8),(.18,bell(1568,.7))]),.28,.45),-18,.03)
t=T(.42); thud=lambda f: modes(T(.2),[(f,.05,1,0),(f*2.02,.03,.55,0),(f*3.1,.015,.3,0)])
save('stuck',room(at(.44,[(0,thud(98)),(.15,thud(82))])+0*0,.10,.15),-11,.03)
# switched off
t=T(.30); ph=2*np.pi*np.cumsum(200*np.exp(-t/.16)+40)/FS; save('off',np.exp(-t/.075)*(np.sin(ph)+.5*np.sin(2*ph)+.3*np.sin(4*ph)),-20,.03)
# shutter of the finding photo, recording on/off
save('shot',room(at(.16,[(0,tick(.004,700,7000)*.5+.0),(.006,hit(1.6,.1)*.6),(.062,tick(.003,900,8000)*.4),(.066,hit(1.9,.08)*.45)]),.10),-15)
save('rec',room(at(.30,[(0,bell(880,.28))]),.15),-20,.03)
# the leak spot is found: three closing ticks and a latch
t3=lambda f: modes(T(.05),[(f,.006,1,0),(f*2.3,.003,.5,.3)])
save('lock',room(at(.62,[(0,.35*t3(1500)),(.07,.45*t3(1700)),(.14,.55*t3(1950)),(.24,.9*hit(1.1,.12)),(.25,.5*bell(1046.5,.34))]),.18,.2),-13,.03)
