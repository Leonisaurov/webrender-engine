package dev.aurora.browser;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** Read-only, exact-file provider: an explicit installer URI grant exposes only a verified update. */
public final class AuroraUpdateProvider extends ContentProvider {
    @Override public boolean onCreate(){return true;}
    private File verified(Uri uri) throws FileNotFoundException {
        if(!("content://"+AuroraUpdates.PACKAGE+".updates/"+AuroraUpdates.APK_NAME).equals(uri.toString())||getContext()==null)
            throw new FileNotFoundException("No verified update");
        File apk=new File(getContext().getCacheDir(),AuroraUpdates.APK_NAME);
        if(!apk.isFile())throw new FileNotFoundException("No verified update");
        return apk;
    }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{
        if(!"r".equals(mode))throw new FileNotFoundException("Read only");
        return ParcelFileDescriptor.open(verified(uri),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri uri,String[] projection,String selection,String[] selectionArgs,String sort){
        try{
            File apk=verified(uri);
            String[] columns=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;
            Object[] values=new Object[columns.length];
            for(int i=0;i<columns.length;i++)values[i]=OpenableColumns.DISPLAY_NAME.equals(columns[i])?apk.getName():
                    OpenableColumns.SIZE.equals(columns[i])?apk.length():null;
            MatrixCursor cursor=new MatrixCursor(columns,1);cursor.addRow(values);return cursor;
        }catch(FileNotFoundException missing){return null;}
    }
    @Override public String getType(Uri uri){return "application/vnd.android.package-archive";}
    @Override public Uri insert(Uri uri,ContentValues values){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues values,String selection,String[] args){throw new UnsupportedOperationException();}
    @Override public int delete(Uri uri,String selection,String[] args){throw new UnsupportedOperationException();}
}
