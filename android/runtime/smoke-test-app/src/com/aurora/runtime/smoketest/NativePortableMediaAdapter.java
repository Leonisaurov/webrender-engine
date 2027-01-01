package com.aurora.runtime.smoketest;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.media.AudioFormat;
import android.media.Image;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import org.json.JSONObject;
/** Bounded Android codec format/packet and pixel adapters. Tested by finite
 * and rolling native fixtures; no browser guest runtime exposure. */
final class NativePortableMediaAdapter {
    static final int W=160,H=96,RATE=44100,MAX_BYTES=2*1024*1024;
    static void require(boolean ok,String reason){if(!ok)throw new AssertionError(reason);}
    static String hex(byte[] b){char[] s=new char[b.length*2],digits="0123456789abcdef".toCharArray();for(int i=0;i<b.length;i++){s[2*i]=digits[(b[i]&255)>>4];s[2*i+1]=digits[b[i]&15];}return new String(s);}
    static byte[] unhex(String s){require(s.length()%2==0&&s.length()<=MAX_BYTES*2,"hex budget");byte[] b=new byte[s.length()/2];for(int i=0;i<b.length;i++){int h=Character.digit(s.charAt(2*i),16),l=Character.digit(s.charAt(2*i+1),16);require(h>=0&&l>=0,"hex syntax");b[i]=(byte)((h<<4)|l);}return b;}
    static void startCode(ByteArrayOutputStream out){out.write(0);out.write(0);out.write(0);out.write(1);}
    static byte[] nalConfig(byte[] avcc,int[] cursor,int count)throws Exception{
        ByteArrayOutputStream out=new ByteArrayOutputStream();int at=cursor[0];require(count>0&&count<=16,"AVC parameter sets");
        for(int i=0;i<count;i++){require(at+2<=avcc.length,"truncated AVC parameter set");int n=((avcc[at]&255)<<8)|(avcc[at+1]&255);at+=2;require(n>0&&at+n<=avcc.length,"AVC parameter set length");startCode(out);out.write(avcc,at,n);at+=n;}cursor[0]=at;return out.toByteArray();
    }
    static byte[] annexB(byte[] packet)throws Exception{
        ByteBuffer in=ByteBuffer.wrap(packet).order(ByteOrder.BIG_ENDIAN);ByteArrayOutputStream out=new ByteArrayOutputStream();
        while(in.hasRemaining()){require(in.remaining()>=4,"truncated NAL length");int n=in.getInt();require(n>0&&n<=in.remaining(),"invalid NAL size");startCode(out);out.write(packet,in.position(),n);in.position(in.position()+n);}return out.toByteArray();
    }
    static MediaFormat videoFormat(JSONObject p)throws Exception{
        byte[] d=unhex(p.getString("description"));require(d.length>=7&&d[0]==1&&(d[4]&3)==3&&p.getString("codec").startsWith("avc1."),"unsupported AVC length/config");
        int[] c={6};byte[] sps=nalConfig(d,c,d[5]&31);require(c[0]<d.length,"PPS count missing");int count=d[c[0]++]&255;byte[] pps=nalConfig(d,c,count);
        MediaFormat fmt=MediaFormat.createVideoFormat("video/avc",W,H);fmt.setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible);
        fmt.setByteBuffer("csd-0",ByteBuffer.wrap(sps));fmt.setByteBuffer("csd-1",ByteBuffer.wrap(pps));return fmt;
    }
    static MediaFormat audioFormat(JSONObject p)throws Exception{
        require(p.getInt("rate")==RATE&&p.getString("codec").equals("mp4a.40.2"),"unsupported native AAC config");
        MediaFormat fmt=MediaFormat.createAudioFormat("audio/mp4a-latm",RATE,1);fmt.setInteger(MediaFormat.KEY_AAC_PROFILE,MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        fmt.setInteger(MediaFormat.KEY_PCM_ENCODING,AudioFormat.ENCODING_PCM_16BIT);fmt.setByteBuffer("csd-0",ByteBuffer.wrap(unhex(p.getString("description"))));return fmt;
    }
    static byte[] imageYuv(Image image){
        Rect crop=image.getCropRect();require(crop.width()==W&&crop.height()==H&&image.getPlanes().length==3,"actual Image dimensions/planes");
        byte[] yuv=new byte[W*H*3/2];int off=0;
        for(int i=0;i<3;i++){Image.Plane p=image.getPlanes()[i];ByteBuffer b=p.getBuffer();int row=p.getRowStride(),pix=p.getPixelStride(),scale=i==0?1:2;int base=b.position()+crop.top/scale*row+crop.left/scale*pix;
            for(int y=0;y<H/scale;y++)for(int x=0;x<W/scale;x++)yuv[off++]=b.get(base+y*row+x*pix);
        }return yuv;
    }
    static int clamp(int a){return Math.max(0,Math.min(255,a));}
    static Bitmap drawFrame(byte[] b){
        int[] argb=new int[W*H];for(int y=0;y<H;y++)for(int x=0;x<W;x++){int p=y*W+x,q=y/2*(W/2)+x/2,c=Math.max(0,(b[p]&255)-16),u=(b[W*H+q]&255)-128,v=(b[W*H+W*H/4+q]&255)-128;argb[p]=0xff000000|clamp((298*c+409*v+128)>>8)<<16|clamp((298*c-100*u-208*v+128)>>8)<<8|clamp((298*c+516*u+128)>>8);}
        Bitmap source=Bitmap.createBitmap(argb,W,H,Bitmap.Config.ARGB_8888),dest=Bitmap.createBitmap(W,H,Bitmap.Config.ARGB_8888);Canvas c=new Canvas(dest);c.drawBitmap(source,0,0,new Paint());source.recycle();return dest;
    }
}
