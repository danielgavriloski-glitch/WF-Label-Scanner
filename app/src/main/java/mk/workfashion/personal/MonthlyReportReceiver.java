package mk.workfashion.personal;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import java.time.Instant;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.ZonedDateTime;

public final class MonthlyReportReceiver extends BroadcastReceiver {
    public static final String EXTRA_MONTH="wfag_review_report";
    private static final int ID=553;
    private static final ZoneId SKOPJE=ZoneId.of("Europe/Skopje");
    private static final String CHANNEL="wfag_monthly_review";

    private static SharedPreferences settings(Context c){return c.getSharedPreferences("wfag_monthly_review",Context.MODE_PRIVATE);}
    private static long noon(YearMonth month){return month.atEndOfMonth().atTime(12,0).atZone(SKOPJE).toInstant().toEpochMilli();}
    private static PendingIntent alarm(Context c,String month){
        return PendingIntent.getBroadcast(c,ID,new Intent(c,MonthlyReportReceiver.class).putExtra(EXTRA_MONTH,month),
            PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
    }
    static void schedule(Context c){schedule(c,false);}
    private static void schedule(Context c,boolean skipCurrent){
        final SharedPreferences prefs=settings(c);
        final long now=System.currentTimeMillis();
        YearMonth month=YearMonth.from(ZonedDateTime.ofInstant(Instant.ofEpochMilli(now),SKOPJE));
        long when=noon(month);
        if(!skipCurrent){
            long snooze=prefs.getLong("snooze_"+month,0);
            if(!prefs.getBoolean("stopped_"+month,false)&&snooze>0)when=snooze;
            else if(prefs.getBoolean("stopped_"+month,false)||prefs.getBoolean("shown_"+month,false)){month=month.plusMonths(1);when=noon(month);}
        }else {month=month.plusMonths(1);when=noon(month);}
        if(when<=now)when=now+2000;
        AlarmManager am=(AlarmManager)c.getSystemService(Context.ALARM_SERVICE);
        PendingIntent pi=alarm(c,month.toString());
        if(Build.VERSION.SDK_INT<31||am.canScheduleExactAlarms())am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,when,pi);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,when,pi);
    }
    static boolean decide(Context c,String month,String decision){
        if(month==null||!month.matches("20[0-9]{2}-(0[1-9]|1[0-2])")||
           !month.equals(YearMonth.now(SKOPJE).toString())||!java.util.Arrays.asList("later","cancel","reviewed").contains(decision))return false;
        SharedPreferences.Editor e=settings(c).edit();
        if("later".equals(decision)){
            long due=System.currentTimeMillis()+7200000;
            e.putLong("snooze_"+month,due).remove("stopped_"+month);
        }else e.putBoolean("stopped_"+month,true).remove("snooze_"+month);
        e.apply();((NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE)).cancel(ID);schedule(c);return true;
    }
    @Override public void onReceive(Context c,Intent intent){
        String month=intent.getStringExtra(EXTRA_MONTH);
        if(month==null||!month.matches("20[0-9]{2}-(0[1-9]|1[0-2])"))return;
        SharedPreferences prefs=settings(c);
        prefs.edit().remove("snooze_"+month).putBoolean("shown_"+month,true).apply();
        boolean sameMonth=month.equals(YearMonth.now(SKOPJE).toString());
        if(sameMonth)schedule(c,true);else schedule(c);
        if(prefs.getBoolean("stopped_"+month,false)||Build.VERSION.SDK_INT>=33&&c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
        NotificationManager nm=(NotificationManager)c.getSystemService(Context.NOTIFICATION_SERVICE);
        nm.createNotificationChannel(new NotificationChannel(CHANNEL,"WFAG месечни извештаи",NotificationManager.IMPORTANCE_DEFAULT));
        Intent open=new Intent(c,MainActivity.class).putExtra(EXTRA_MONTH,month).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pick=PendingIntent.getActivity(c,ID,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        Notification n=new Notification.Builder(c,CHANNEL).setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("WFAG: Провери го месечниот извештај")
            .setContentText("Не е испратено ништо. Отвори за преглед.").setAutoCancel(true).setContentIntent(pick).build();
        nm.notify(ID,n);
    }
}
