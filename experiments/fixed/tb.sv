// Testbench only: synchronous reset, inter-frame turnover and deliberate symbol stalls.
`default_nettype none
module tb;
 reg clk=0,rst=1,normalize=0,in_valid=0,sym_ready=0;
 reg signed [15:0] in_i=0,in_q=0;
 wire in_ready,sym_valid,done,accepted;
 wire [1:0] sym_bits;
 wire signed [9:0] freq_bin,residue;
 wire [4:0] start;
 wire [42:0] best_score,best_power;
 wire [15:0] sat_count;
 wire [3:0] gain_shift;
 burst_rx dut(.*);
 reg [31:0] sample;
 reg [1:0] saved;
 reg waiting;
 integer f,n,idx,frames,stall,cycles,writes,reads,pauses,bubbles,first,rc,abort_check;
 task automatic tick;
 begin #1;clk=1;#1;clk=0;#1;end
 endtask
 task automatic flush;
 begin
   rst=1;in_valid=1;sym_ready=1;#1;
   if(in_ready!==0 || sym_valid!==0 || done!==0) $fatal(1,"reset");
   tick();rst=0;in_valid=0;sym_ready=0;#1;
   if(in_ready!==1 || sym_valid!==0 || accepted!==0) $fatal(1,"restart");
 end
 endtask
 initial begin
   f=$fopen("vectors.hex","r");
   if(f==0 || $fscanf(f,"%d %d",frames,abort_check)!=2) $fatal(1,"file");
   flush();
   if(abort_check) begin
     in_valid=1;in_i=-32768;in_q=32767;
     repeat(71)tick();
     flush();
     in_valid=1;
     for(idx=0;idx<2936;idx=idx+1) begin
       if($fscanf(f,"%h",sample)!=1)$fatal(1,"abort vector");
       {in_i,in_q}=sample;tick();
     end
     in_valid=0;idx=0;
     while(!sym_valid && idx<40000) begin tick();idx=idx+1;end
     if(!sym_valid)$fatal(1,"need blocked symbol");
     saved=sym_bits;
     repeat(9)begin tick();if(!sym_valid || sym_bits!==saved)$fatal(1,"stall");end
     flush();$display("ABORT partial=71 blocked=9 PASS");
   end
   for(n=0;n<frames;n=n+1) begin
     if($fscanf(f,"%d %d",normalize,stall)!=2)$fatal(1,"header");
     cycles=0;writes=0;reads=0;pauses=0;bubbles=0;first=-1;waiting=0;
     $write("BITS %0d ",n);
     while(!done && cycles<43000) begin
       sym_ready=(!stall || ((cycles%7)!=1 && (cycles%13)!=2));
       in_valid=writes<2936 && (!stall || cycles%11!=3);
       if(writes<2936 && !in_valid)bubbles=bubbles+1;
       if(in_valid) begin
         if($fscanf(f,"%h",sample)!=1)$fatal(1,"sample");
         {in_i,in_q}=sample;
       end
       #1;
       if(^{in_ready,sym_valid,done}===1'bx)$fatal(1,"X control");
       if(in_valid && !in_ready)$fatal(1,"input refused during block");
       if(writes==2936 && in_ready)$fatal(1,"premature ready");
       if(in_valid && in_ready) writes=writes+1;
       if(waiting && (!sym_valid || saved!==sym_bits))$fatal(1,"symbol changed under backpressure");
       waiting=sym_valid && !sym_ready;saved=sym_bits;
       if(waiting)pauses=pauses+1;
       if(sym_valid && sym_ready) begin
         if(^sym_bits===1'bx)$fatal(1,"X bits");
         if(first<0) first=cycles;
         $write("%b",sym_bits);reads=reads+1;
       end
       tick();cycles=cycles+1;
     end
     $display("");
     if(!done || writes!=2936 || reads!=(accepted ? 1680 : 0) || waiting)$fatal(1,"count");
     if(^{accepted,start,freq_bin,residue,best_score,best_power,sat_count,gain_shift}===1'bx)$fatal(1,"X result");
     $display("END %0d %0d %0d %0d %0d %0d %0d %0d %0d %0d %0d %0d %0d %0d",n,
       start,freq_bin,residue,accepted,best_score,best_power,gain_shift,sat_count,cycles,pauses,bubbles,reads,first);
     in_valid=0;tick();
     if(!in_ready || sym_valid || done)$fatal(1,"turnover");
   end
   $display("COMPLETE %0d",frames);
   $finish;
 end
endmodule
`default_nettype wire
