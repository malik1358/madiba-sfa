package com.madiba.sfa;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeGpsTrackerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
