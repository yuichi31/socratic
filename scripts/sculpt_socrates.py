"""Socrates, modelled as a distance field and read off as slices: how far the stone reaches from a vertical axis, for
every height and every direction."""
import base64
from pathlib import Path

import numpy as np
S, N = 160, 192  # as in frontend/src/sculpt/forms.ts
def smin(a,b,k): h=np.clip(.5+.5*(b-a)/k,0,1); return b*(1-h)+a*h-k*h*(1-h)
def smax(a,b,k): return -smin(-a,-b,k)
def ell(p,c,r):
    q=(p-np.array(c))/np.array(r); k0=np.linalg.norm(q,axis=-1); k1=np.linalg.norm(q/np.array(r),axis=-1)
    return np.where(k1>1e-9,k0*(k0-1)/np.maximum(k1,1e-9),-min(r))
def cap(p,a,b,ra,rb=None):
    rb=ra if rb is None else rb; a=np.array(a,float); b=np.array(b,float); d=b-a
    t=np.clip(((p-a)@d)/(d@d),0,1); return np.linalg.norm(p-(a+t[...,None]*d),axis=-1)-(ra+(rb-ra)*t)
def both(f): return lambda p: np.minimum(f(p),f(p*np.array([1,-1,1])))
def box(p,c,h,r):
    q=np.abs(p-np.array(c))-np.array(h)+r; return np.linalg.norm(np.maximum(q,0),axis=-1)+np.minimum(q.max(-1),0)-r
HEAD=.90; LIFT=.135      # the head is a little shorter than it was drawn, and sits lower between the shoulders
def locks(ang,z,n,tier,amp,sway=2.2):
    """Curls in rows, each row shifted against the one above, as on an old marble beard."""
    t=z/tier; row=np.floor(t); u=t-row; ph=row*2.1
    fat=np.sin(np.pi*np.clip(u,0,1))**.6
    return amp*(fat*(.55+.45*np.cos(n*ang+ph+sway*np.sin(np.pi*u)))-.35)
def head(p):
    x,y,z=p[...,0],p[...,1],p[...,2]; ay=np.abs(y); m=p.copy(); m[...,1]=ay
    d=ell(p,(-.050,0,.655),(.385,.325,.350))
    d=smin(d,ell(p,(.085,0,.40),(.262,.238,.36)),.10)
    d=smin(d,ell(p,(.125,0,.72),(.225,.245,.20)),.10)
    d=smin(d,cap(m,(.335,0,.580),(.272,.195,.560),.040,.036),.045)
    d=smax(d,-ell(m,(.405,.122,.497),(.095,.082,.058)),.045)
    d=smin(d,ell(m,(.268,.120,.492),(.066,.074,.060)),.020)          # the eye; its lids are drawn on it (drawn)
    d=smin(d,ell(m,(.205,.165,.392),(.100,.088,.100)),.10)
    d=smin(d,cap(p,(.340,0,.560),(.408,0,.425),.032,.044),.030)
    d=smin(d,ell(p,(.425,0,.392),(.062,.064,.052)),.028)
    d=smin(d,ell(m,(.385,.062,.372),(.050,.036,.034)),.020)
    ang=np.arctan2(ay,x+.02)
    beard=ell(p,(.130,0,.060),(.250,.248,.265))
    beard=smin(beard,ell(p,(.175,0,-.130),(.190,.195,.215)),.09)
    beard=smin(beard,cap(m,(.030,.225,.42),(.110,.205,.12),.060,.082),.06)
    beard=beard-locks(ang,z+.02,13,.118,.034)
    d=smin(d,beard,.022)
    d=smin(d,cap(m,(.402,.014,.318),(.335,.135,.232),.042,.036)-.004*np.sin(40*ay+22*z),.018)
    d=smin(d,cap(m,(.335,.135,.232),(.285,.180,.150),.034,.018),.016)
    d=smin(d,ell(p,(.378,0,.236),(.042,.070,.027)),.010)
    d=smax(d,-cap(p,(.428,-.060,.268),(.428,.060,.268),.013),.012)
    d=smin(d,ell(m,(.005,.320,.470),(.054,.040,.094)),.018)
    d=smax(d,-ell(m,(.030,.356,.480),(.028,.022,.054)),.014)
    a=np.arctan2(ay,-(x+.02))
    hair=ell(p,(-.085,0,.520),(.375,.345,.320))-locks(a,z+.03,9,.125,.036,2.6)
    hair=smax(hair,(x-.020)-.22*(z-.45),.02); hair=smax(hair,z-.79-.25*x,.03)
    return smin(d,hair,.016)
def body(p):
    x,y,z=p[...,0],p[...,1],p[...,2]; ay=np.abs(y); m=p.copy(); m[...,1]=ay
    chest=ell(p,(-.035,0,-.565),(.272,.555,.300))
    chest=smin(chest,ell(m,(-.055,.33,-.50),(.20,.22,.17)),.10)
    chest=smin(chest,ell(m,(.125,.17,-.63),(.135,.175,.13)),.09)
    chest=smin(chest,cap(m,(.10,.03,-.345),(-.02,.36,-.350),.026),.05)
    chest=smax(chest,cap(p,(.24,0,-.42),(.24,0,-.95),.010)*-1,.05)
    s=y*.86+(z+.60)*.62
    fold=np.sin(30*(y*.50-(z+.6)*.92)+3.5*x)
    cloak=chest-.036-.019*np.sign(fold)*np.abs(fold)**.7
    cloak=smax(cloak,-(s-.015),.02)
    chest=smin(chest,cloak,.012)
    chest=smax(chest,-(z+.835)-.30*ay*ay,.03)
    d=smin(chest,cap(p,(-.075,0,-.55),(-.045,0,.10),.215,.195),.07)
    d=smin(d,cap(p,(-.03,0,-.97),(-.03,0,-.80),.120,.165),.05)
    d=np.minimum(d,box(p,(-.03,0,-1.055),(.215,.215,.058),.012))
    return np.minimum(d,box(p,(-.03,0,-.978),(.178,.178,.026),.012))
def field(p):
    h=p.copy(); h[...,2]=p[...,2]/HEAD; b=p.copy(); b[...,2]=p[...,2]-LIFT
    return smin(head(h),body(b),.030)
Z0,Z1=-1.112+LIFT,1.019*HEAD
def slices(S=S,N=N):
    z=Z0+(Z1-Z0)*(np.arange(S)+.5)/S; th=2*np.pi*np.arange(N)/N
    R=np.linspace(0.0,.80,401)
    out=np.zeros((S,N))
    for i,zz in enumerate(z):
        P=np.stack([np.outer(R,np.cos(th)),np.outer(R,np.sin(th)),np.full((len(R),N),zz)],-1)
        f=field(P); inside=f<0
        last=np.where(inside.any(0), len(R)-1-np.argmax(inside[::-1],0), 0)
        for j in range(N):
            k=last[j]
            if not inside[:,j].any(): continue
            if k+1<len(R): a,b=f[k,j],f[k+1,j]; out[i,j]=R[k]+(R[1]-R[0])*(-a)/(b-a)
            else: out[i,j]=R[k]
    return z,out
def eased(r,round_=.021,up=.034):
    """No wall steeper than a slice and a side can show: where the stone hangs over, the hollow under it is filled."""
    for _ in range(24):
        for axis,most in ((1,round_),(0,up)):
            for way in (1,-1):
                by=np.roll(r,way,axis)-most
                if axis==0: by[0 if way==1 else -1]=0
                r=np.where(r>0,np.maximum(r,by),r)
    for axis in (1,0):
        a,b=np.roll(r,1,axis),np.roll(r,-1,axis)
        if axis==0: a[0]=r[0]; b[-1]=r[-1]
        r=np.where(r>0,(a+2*r+b)/4,r)
    return r
def drawn(r,z,N=N):
    """What is too fine to build: lids, pupils and the lines on the forehead, drawn into the skin."""
    th=2*np.pi*np.arange(N)/N; y,x=r*np.sin(th),r*np.cos(th); h=(z/HEAD)[:,None]; ay=np.abs(y); front=np.where(x>.1,1.,0.)
    bump=lambda at,wide: np.exp(-(at/wide)**2)
    u=(ay-.120)/.072; k=np.cos(np.clip(u,-1,1)*np.pi/2); held=np.clip((1.12-np.abs(u))/.22,0,1)
    over,under=h-(.494+.034*k**.8+.006*u),(.494-.020*k)-h
    lids=.017*bump(over-.007,.0095)-.020*bump(over-.034,.013)*np.clip(1.1-np.abs(u),0,1)+.010*bump(under-.006,.009)-.007*bump(under-.026,.012)
    pupil=-.015*np.exp(-(((ay-.116)/.0125)**2+((h-.503)/.0125)**2))
    lines=-.0045*(bump(h-.655-.02*np.cos(9*y),.007)+bump(h-.700-.02*np.cos(8*y),.007))*np.clip((.20-ay)/.06,0,1)
    between=-.008*bump(ay-.020,.008)*bump(h-.560,.030)
    return r+front*(lids*held+pupil+lines+between)
if __name__ == "__main__":
    half = (Z1 - Z0) / 2
    z, r = slices()
    r = drawn(eased(r), z) / half
    r[-1] = np.minimum(r[-1], r[-2] * .6)  # the crown closes
    most = float(np.ceil(r.max() * 1000) / 1000)
    whole = np.clip(np.round(r / most * 4095), 0, 4095).astype(np.uint16).reshape(-1, 2)
    three = np.stack([whole[:, 0] >> 4, ((whole[:, 0] & 15) << 4) | (whole[:, 1] >> 8), whole[:, 1] & 255], -1)
    data = base64.b64encode(three.astype(np.uint8).tobytes()).decode()
    out = Path(__file__).parents[1] / "frontend/src/sculpt/socrates.ts"
    out.write_text(
        "// Socrates in slices, made by scripts/sculpt_socrates.py: 12 bits for how far the stone reaches, in shares of MOST.\n"
        f"export const MOST = {most};\n/** Where his pupils are: to each side, and how high. */\nexport const EYE = [{.116 / half:.4f}, {(.503 * HEAD - (Z0 + Z1) / 2) / half:.4f}] as const;\nexport const SOCRATES = \"{data}\";\n"
    )
    print(f"{out}: {len(data)} characters, widest {most}")
