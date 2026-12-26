// Local batch OFDM subchain. One complex product per cycle. No frame detector.
`default_nettype none
module burst_rx(
 input wire clk,rst,normalize,
 input wire in_valid,output wire in_ready,
 input wire signed [15:0] in_i,in_q,
 output wire sym_valid,input wire sym_ready,output wire [1:0] sym_bits,
 output wire done,output reg accepted,output reg [4:0] start,
 output reg signed [9:0] freq_bin,output reg signed [9:0] residue,
 output reg [42:0] best_score,best_power,output reg [15:0] sat_count,
 output reg [3:0] gain_shift);
 `include "tables.vh"
 localparam LOAD=0,GAIN=1,LAG=2,REDUCE=3,ANGLE=4,PICK=5,ROT=6,CORR=7,ENERGY=8,
            NARROW=9,POWER=10,NEXT=11,GATE=12,SAMPLES=13,BFLY=14,TRAIN=15,
            EQUAL=16,PILOT=17,BITS=18,RESULT=19;
 reg [4:0] state;
 reg [31:0] frame[0:2935];
 reg [35:0] win[0:103];
 reg signed [17:0] fr[0:63],fi[0:63];
 reg signed [22:0] hr[0:63],hi[0:63];
 reg [11:0] ptr;
 reg [15:0] peak;
 reg norm;
 reg signed [47:0] ar,ai,best_dot;
 reg [42:0] energy;
 reg signed [17:0] zr,zi;
 reg [7:0] idx;
 reg [1:0] branch;
 reg [4:0] delay_idx;
 reg [5:0] k,block;
 reg [6:0] cp;
 reg [2:0] stage;
 reg [4:0] bf;
 reg [19:0] phase,inc;
 reg selected;
 function automatic [15:0] mag(input signed [15:0] v);
   mag=v[15] ? -v : v;
 endfunction
 function automatic [3:0] gain(input [15:0] p);
   if(p==0 || p>=4096) gain=0;
   else if(p<64) gain=8;
   else if(p<128) gain=7;
   else if(p<256) gain=6;
   else if(p<512) gain=5;
   else if(p<1024) gain=4;
   else if(p<2048) gain=3;
   else gain=2;
 endfunction
 function automatic signed [17:0] sat(input signed [47:0] v);
   if(v>131071) sat=18'sd131071;
   else if(v< -131071) sat= -18'sd131071;
   else sat=v[17:0];
 endfunction
 function automatic clamp(input signed [47:0] r,input signed [47:0] i);
   clamp=(r>131071 || r< -131071 || i>131071 || i< -131071);
 endfunction
 function automatic [5:0] rev(input [5:0] v);
   rev={v[0],v[1],v[2],v[3],v[4],v[5]};
 endfunction
 function automatic [19:0] increment(input signed [10:0] b);
   reg [10:0] ab;
   reg [19:0] u;
   begin ab=b[10] ? -b : b;u={6'd0,tuning(ab[8:0])};increment=b[10] ? -u : u;end
 endfunction
 wire [15:0] amp=mag(in_i)>mag(in_q)?mag(in_i):mag(in_q);
 wire signed [10:0] center=$signed({residue[9],residue})+
       (branch==0 ? -11'sd256 : branch==1 ? 11'sd0 : 11'sd256);
 wire [31:0] samp=frame[ptr];
 wire [31:0] later=frame[(state==LAG)?ptr+12'd80:12'd0];
 wire signed [17:0] xr=$signed({{2{samp[31]}},samp[31:16]}) <<< gain_shift;
 wire signed [17:0] xi=$signed({{2{samp[15]}},samp[15:0]}) <<< gain_shift;
 wire signed [17:0] yr=$signed({{2{later[31]}},later[31:16]}) <<< gain_shift;
 wire signed [17:0] yi=$signed({{2{later[15]}},later[15:0]}) <<< gain_shift;
 wire [6:0] wa=7'd16+delay_idx+k;
 wire [35:0] obs=win[wa];
 wire [31:0] tpl=reference(k);
 wire [1:0] sg=signs(k);
 wire [6:0] half=7'd1<<stage;
 wire [6:0] off={2'b0,bf}&(half-1'b1);
 wire [5:0] aidx=(({2'b0,bf}-off)<<1)+off;
 wire [5:0] bidx=aidx+half[5:0];
 wire [7:0] tw={1'b0,off}<<(7-stage);
 wire [7:0] angle=state==ANGLE ? idx^8'h80 : state==BFLY ? tw : phase[19:12]+phase[11];
 wire [35:0] rot=osc(angle);
 wire pilot=(k==7 || k==21 || k==43 || k==57);
 wire signed [47:0] ch_r=($signed(hr[k])+48'sd4)>>>3;
 wire signed [47:0] ch_i=($signed(hi[k])+48'sd4)>>>3;
 wire [5:0] data_addr=(state==BFLY) ? bidx : k;
 wire signed [17:0] data_r=fr[data_addr],data_i=fi[data_addr];
 reg signed [17:0] ur,ui,vr,vi;
 always @* begin
   ur=0;ui=0;vr=0;vi=0;
   case(state)
     LAG:begin ur=yr;ui=yi;vr=xr;vi=-xi;end
     ANGLE:begin ur=zr;ui=zi;vr=rot[35:18];vi=rot[17:0];end
     ROT,SAMPLES:begin ur=xr;ui=xi;vr=rot[35:18];vi=rot[17:0];end
     CORR:begin ur=obs[35:18];ui=obs[17:0];vr=$signed(tpl[31:16]);vi=-$signed(tpl[15:0]);end
     ENERGY:begin ur=obs[35:18];ui=obs[17:0];vr=ur;vi=-ui;end
     POWER:begin ur=zr;ui=zi;vr=zr;vi=-zi;end
     BFLY:begin ur=data_r;ui=data_i;vr=rot[35:18];vi=rot[17:0];end
     TRAIN:begin ur=data_r;ui=data_i;vr=sg[1] ? -1 : 1;vi=sg[0] ? 1 : -1;end
     EQUAL:begin ur=data_r;ui=data_i;vr=sat(ch_r);vi=-sat(ch_i);end
     BITS:begin ur=data_r;ui=data_i;vr=zr;vi=-zi;end
     default:begin end
   endcase
 end
 wire signed [35:0] p0=ur*vr,p1=ui*vi,p2=ur*vi,p3=ui*vr;
 wire signed [47:0] mr=$signed(p0)-$signed(p1),mi=$signed(p2)+$signed(p3);
 wire signed [47:0] rr=(mr+48'sd32768)>>>16,ri=(mi+48'sd32768)>>>16;
 wire signed [47:0] eqr=(mr+48'sd2048)>>>12,eqi=(mi+48'sd2048)>>>12;
 wire signed [47:0] tr=$signed(fr[aidx]),ti=$signed(fi[aidx]);
 wire signed [47:0] plus_r=stage[0]? ((tr+rr+48'sd1)>>>1) : tr+rr;
 wire signed [47:0] plus_i=stage[0]? ((ti+ri+48'sd1)>>>1) : ti+ri;
 wire signed [47:0] minus_r=stage[0]? ((tr-rr+48'sd1)>>>1) : tr-rr;
 wire signed [47:0] minus_i=stage[0]? ((ti-ri+48'sd1)>>>1) : ti-ri;
 wire signed [47:0] narrow_r=(ar+48'sd16384)>>>15,narrow_i=(ai+48'sd16384)>>>15;
 wire signed [47:0] lag_r=(ar+48'sd4194304)>>>23,lag_i=(ai+48'sd4194304)>>>23;
 wire signed [47:0] pilot_r=(ar+48'sd2)>>>2,pilot_i=(ai+48'sd2)>>>2;
 wire [47:0] scorex={5'd0,best_score},powerx={5'd0,best_power};
 wire pass=(best_power!=0) && ((scorex<<4)+(scorex<<3)+scorex >= (powerx<<1)+powerx);
 assign in_ready=!rst && state==LOAD;
 assign sym_valid=!rst && state==BITS && !pilot;
 assign sym_bits={mr[47],mi[47]};
 assign done=!rst && state==RESULT;
 always @(posedge clk) begin
   if(rst) begin
     state<=LOAD;ptr<=0;peak<=0;accepted<=0;sat_count<=0;gain_shift<=0;
     idx<=0;branch<=0;delay_idx<=0;k<=0;stage<=0;bf<=0;phase<=0;inc<=0;
     best_score<=0;best_power<=0;start<=0;freq_bin<=0;residue<=0;
     ar<=0;ai<=0;zr<=0;zi<=0;energy<=0;block<=0;cp<=0;norm<=0;selected<=0;best_dot<=0;
   end else case(state)
     LOAD: if(in_valid) begin
       if(ptr==0) norm<=normalize;
       frame[ptr]<={in_i,in_q};
       // Never let unused prefix/tail padding set the scale. The union of all
       // non-CP FFT windows spans 16..2903, including the acquisition reads.
       if(ptr>=16 && ptr<=2903 && amp>peak) peak<=amp;
       if(ptr==2935) state<=GAIN;else ptr<=ptr+1'b1;
     end
     GAIN:begin
       gain_shift<=norm ? gain(peak) : 0;sat_count<=0;ptr<=64;ar<=0;ai<=0;
       best_score<=0;best_power<=0;selected<=0;accepted<=0;state<=LAG;
     end
     LAG:begin
       ar<=ar+mr;ai<=ai+mi;
       if(ptr==559) state<=REDUCE;else ptr<=ptr+1'b1;
     end
     REDUCE:begin
       zr<=sat(lag_r);zi<=sat(lag_i);idx<=0;state<=ANGLE;
       sat_count<=sat_count+clamp(lag_r,lag_i);
     end
     ANGLE:begin
       if(idx==0 || mr>best_dot) begin best_dot<=mr;residue<=$signed(angle);end
       if(idx==255) begin branch<=0;state<=PICK;end else idx<=idx+1'b1;
     end
     PICK:begin
       if(center>272 || center< -272) state<=NEXT;
       else begin ptr<=0;inc<=increment(center);phase<=0;state<=ROT;end
     end
     ROT:begin
       win[ptr[6:0]]<={sat(rr),sat(ri)};phase<=phase+inc;
       sat_count<=sat_count+clamp(rr,ri);
       if(ptr==103) begin delay_idx<=0;k<=0;ar<=0;ai<=0;energy<=0;state<=CORR;end
       else ptr<=ptr+1'b1;
     end
     CORR:begin ar<=ar+mr;ai<=ai+mi;state<=ENERGY;end
     ENERGY:begin
       energy<=energy+mr[42:0];
       if(k==63) state<=NARROW;else begin k<=k+1'b1;state<=CORR;end
     end
     NARROW:begin
       zr<=sat(narrow_r);zi<=sat(narrow_i);sat_count<=sat_count+clamp(narrow_r,narrow_i);state<=POWER;
     end
     POWER:begin
       if(!selected || mr[42:0]>best_score) begin
         selected<=1;best_score<=mr[42:0];best_power<=energy;start<=delay_idx;freq_bin<=center[9:0];
       end
       if(delay_idx==24) state<=NEXT;
       else begin delay_idx<=delay_idx+1'b1;ar<=0;ai<=0;energy<=0;k<=0;state<=CORR;end
     end
     NEXT:if(branch==2) state<=GATE;else begin branch<=branch+1'b1;state<=PICK;end
     GATE:begin
       accepted<=pass;
       if(!pass) state<=RESULT;
       else begin
         state<=SAMPLES;ptr<=0;phase<=0;inc<=increment({freq_bin[9],freq_bin});block<=0;cp<=0;
       end
     end
     SAMPLES:begin
       ptr<=ptr+1'b1;phase<=phase+inc;
       if(ptr>=start) begin
         if(cp>=16) begin
           fr[rev(cp[5:0]-6'd16)]<=sat(rr);fi[rev(cp[5:0]-6'd16)]<=sat(ri);
           sat_count<=sat_count+clamp(rr,ri);
         end
         if(cp==79) begin state<=BFLY;stage<=0;bf<=0;cp<=0;end
         else cp<=cp+1'b1;
       end
     end
     BFLY:begin
       fr[aidx]<=sat(plus_r);fi[aidx]<=sat(plus_i);
       fr[bidx]<=sat(minus_r);fi[bidx]<=sat(minus_i);
       sat_count<=sat_count+clamp(plus_r,plus_i)+clamp(minus_r,minus_i);
       if(bf==31) begin
         bf<=0;
         if(stage==5) begin k<=0;ar<=0;ai<=0;state<=block<8 ? TRAIN : EQUAL;end
         else stage<=stage+1'b1;
       end else bf<=bf+1'b1;
     end
     TRAIN:begin
       if(block==0) begin hr[k]<=mr[22:0];hi[k]<=mi[22:0];end
       else begin hr[k]<=hr[k]+mr[22:0];hi[k]<=hi[k]+mi[22:0];end
       if(k==63) begin block<=block+1'b1;state<=SAMPLES;end else k<=k+1'b1;
     end
     EQUAL:begin
       fr[k]<=sat(eqr);fi[k]<=sat(eqi);
       sat_count<=sat_count+clamp(ch_r,ch_i)+clamp(eqr,eqi);
       if(pilot) begin ar<=ar+sat(eqr);ai<=ai+sat(eqi);end
       if(k==63) state<=PILOT;else k<=k+1'b1;
     end
     PILOT:begin
       zr<=sat(pilot_r);zi<=sat(pilot_i);sat_count<=sat_count+clamp(pilot_r,pilot_i);
       k<=0;state<=BITS;
     end
     BITS:if(pilot || sym_ready) begin
       if(k==63) begin
         if(block==35) state<=RESULT;else begin block<=block+1'b1;state<=SAMPLES;end
       end else k<=k+1'b1;
     end
     RESULT:begin state<=LOAD;peak<=0;ptr<=0;end
     default:begin state<=LOAD;ptr<=0;peak<=0;end
   endcase
 end
endmodule
`default_nettype wire
