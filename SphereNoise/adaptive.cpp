#include <bits/stdc++.h>
#include <omp.h>
using namespace std;
struct P{ double x,y,z;
 P operator+(P b)const{return{x+b.x,y+b.y,z+b.z};}
 P operator-(P b)const{return{x-b.x,y-b.y,z-b.z};}
 P operator*(double d)const{return{x*d,y*d,z*d};}
 double dot(P b)const{return x*b.x+y*b.y+z*b.z;}
 P cross(P b)const{return{y*b.z-z*b.y,z*b.x-x*b.z,x*b.y-y*b.x};}
 double sq()const{return dot(*this);}
 P unit()const{return *this*(1/sqrt(sq()));}
};
struct Face{int a,b,c;};
struct Ref{double w,u,v,k;};
int main(int argc,char**argv){
 int N,M,T=argc>1?atoi(argv[1]):100;
 FILE*fp=fopen("adaptive-input.bin","rb");assert(fp);
 auto get=[&](auto*p,int n){if(fread(p,sizeof(*p),n,fp)!=size_t(n))abort();};
 get(&N,1);get(&M,1);
 vector<P> v(N),q(N),g(N),mom(N),start;
 vector<Face> f(M);vector<Ref> ref(M);
 vector<double> vel(N),cap(N),scale(N,1);
 get(v.data(),N);get(f.data(),M);get(q.data(),N);fclose(fp);start=q;
 double sum=0;
 for(int i=0;i<M;i++){
 auto [a,b,c]=f[i];P x=v[b]-v[a],y=v[c]-v[a];double A=sqrt(x.cross(y).sq());sum+=A;
 ref[i]={A,y.sq(),x.sq(),-x.dot(y)};
 }
 for(auto&r:ref)r.w/=sum;
 int mode=atoi(argv[2]);vector<double> hot(M);ifstream("adaptive-hot.bin",ios::binary).read((char*)hot.data(),M*sizeof(double));
 vector<vector<int>> nbr(N);
 for(auto [a,b,c]:f){nbr[a].push_back(b);nbr[b].push_back(c);nbr[c].push_back(a);}
 vector<P> tmp(N);vector<double> mask(N);ifstream("adaptive-mask.bin",ios::binary).read((char*)mask.data(),N*sizeof(double));
 double best=1e100,window=best;int stale=0;
 double begin=omp_get_wtime();
 vector<P> grad(3*M);vector<double> heights(M);
 cout<<"step,sec,area,shape,tail,within2,flips,score,objective,hotloss\n";
 for(int t=0;t<=T;t++){
 double obj=0,hl=0,area=0,shape=0,tail=0,within=0;int bad=0;
 #pragma omp parallel for reduction(+:obj,hl,area,shape,tail,within,bad) schedule(static)
 for(int i=0;i<M;i++){
 auto [a,b,c]=f[i];auto [w,u,h,k]=ref[i];
 P A=q[a],B=q[b],C=q[c],X=B-A,Y=C-A,Z=X.cross(Y);
 double nn=Z.sq(),D=A.dot(Z),H=1+A.dot(B)+A.dot(C)+B.dot(C);
 if(!(D>0)){bad++;continue;}
 double O=2*atan2(D,H),l=log(O/(4*M_PI*w)),e=min(0.,l+2);
 double Q=u*X.sq()+h*Y.sq()+2*k*X.dot(Y);
 area+=w*l*l;tail+=w*e*e;within+=w*(abs(l)<log(2.));
 double K=Q/(2*sqrt(nn)*w*sum);shape+=w*log(K);
 heights[i]=sqrt(D*D/max({X.sq(),Y.sq(),(X-Y).sq()}));
 double focus=1+2*hot[i];
 double coef=2.8+.9*hot[i],pen=.35;
 double z=cosh(.5*l);
 double mu0=.035;
 obj+=w*focus*(.25*l*l+.15*e*e+coef*(K-1)+pen*(K*z-1))+mu0*Q/(8*M_PI*w*sum);
 hl+=w*hot[i]*(l*l+log(K));
 double d=w*focus*(.5*l+.30*e+.5*pen*K*sinh(.5*l))*2/(O*(H*H+D*D)),r=H*d,s=-D*d;
 P gx=((X*u+Y*k)*(2/Q)-Y.cross(Z)*(1/nn))*(focus*(coef+pen*z)*w*K);
 P gy=((Y*h+X*k)*(2/Q)-Z.cross(X)*(1/nn))*(focus*(coef+pen*z)*w*K);
 double mu=mu0/(4*M_PI); gx=gx+(X*u+Y*k)*(mu/(w*sum)); gy=gy+(Y*h+X*k)*(mu/(w*sum));
 grad[3*i]=B.cross(C)*r+(B+C)*s-gx-gy;
 grad[3*i+1]=C.cross(A)*r+(C+A)*s+gx;
 grad[3*i+2]=A.cross(B)*r+(A+B)*s+gy;
 }
 if(t%5==0||bad||t==T){
 cout<<setprecision(10)<<t<<","<<omp_get_wtime()-begin<<","<<area<<","<<shape<<","<<tail<<","<<within<<","<<bad<<","<<area+.65*shape+.15*tail<<","<<obj<<","<<hl<<endl;
 if(bad){if(t==0)return 2;break;}
 if(t%25==0||t==T){
  if(obj<best){best=obj;ofstream out("adaptive-best.bin",ios::binary);out.write((char*)q.data(),N*sizeof(P));ofstream("adaptive-best.txt")<<t;}
  if(t%100==0){
   stale=best>=window*.998?stale+1:0;window=best;
   if(stale>=2)break;
  }
 }
 
 }
 if(t==T)break;
 fill(g.begin(),g.end(),P{});fill(cap.begin(),cap.end(),1.);
 for(int i=0;i<M;i++){
 auto [a,b,c]=f[i];int j=3*i;
 for(int x:{a,b,c}){g[x]=g[x]+grad[j++];cap[x]=min(cap[x],heights[i]);}
 }
 int passes=t<30?4:t<75?2:0;
 for(int pass=0;pass<passes;pass++){
 #pragma omp parallel for
 for(int i=0;i<N;i++){
 P h=g[i]*.5;
 for(int j:nbr[i])h=h+g[j]*(.5/nbr[j].size());
 tmp[i]=h-q[i]*h.dot(q[i]);
 }
 g.swap(tmp);
 }
 double rate=.052*(.12+.88*pow(cos(.5*M_PI*max(0.,(t-.55*T)/(.45*T))),2)),bias=sqrt(1-pow(.99,t+1))/(1-pow(.9,t+1));
 #pragma omp parallel for
 for(int i=0;i<N;i++){
 P p=q[i],z=g[i]-p*g[i].dot(p);
 if(!t)scale[i]=cap[i];
 mom[i]=mom[i]*.9+z*.1;vel[i]=.99*vel[i]+.01*z.sq();
 P move=mom[i]*(-rate*scale[i]*bias/(sqrt(vel[i])+1e-16))+(start[i]-p)*(rate*.0001);
 move=move-p*move.dot(p);
 if(mask[i]==0)continue; q[i]=(p+move*mask[i]*min(1.,.129*cap[i]/(sqrt(move.sq())+1e-20))).unit();
 }
 }
}
