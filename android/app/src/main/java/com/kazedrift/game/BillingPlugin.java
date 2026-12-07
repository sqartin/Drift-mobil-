package com.kazedrift.game;

import androidx.annotation.NonNull;
import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.ConsumeParams;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Google Play Billing for the in-game store (one-time products: Premium, Remove ads, the starter pack and the
 * yen packs). The page asks for the products, starts a purchase and gets every purchase update as a
 * "purchases" event; it pays out the purchase first and then finishes it here: consume (yen packs, so they
 * can be bought again) or acknowledge (the one-time products). Google refunds a purchase that is not
 * finished within three days, so the page also asks for the open purchases on every start (queryOwned).
 */
@CapacitorPlugin(name = "KazeBilling")
public class BillingPlugin extends Plugin implements PurchasesUpdatedListener {
    private BillingClient client;
    private final Map<String, ProductDetails> details = new HashMap<>();
    private final List<Runnable> waiting = new ArrayList<>();
    private final List<PluginCall> waitingCalls = new ArrayList<>();
    private boolean connecting = false;

    @Override
    public void load() {
        client = BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build();
    }

    /** run `then` once the client is connected; a failed connection rejects the call */
    private void whenReady(PluginCall call, Runnable then) {
        if (client.isReady()) { then.run(); return; }
        synchronized (waiting) { waiting.add(then); waitingCalls.add(call); }
        if (connecting) return;
        connecting = true;
        client.startConnection(new BillingClientStateListener() {
            @Override
            public void onBillingSetupFinished(@NonNull BillingResult r) {
                connecting = false;
                List<Runnable> run; List<PluginCall> calls;
                synchronized (waiting) { run = new ArrayList<>(waiting); calls = new ArrayList<>(waitingCalls); waiting.clear(); waitingCalls.clear(); }
                if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) { for (Runnable x : run) x.run(); }
                else for (PluginCall c : calls) c.reject("billing unavailable: " + r.getDebugMessage(), String.valueOf(r.getResponseCode()));
            }
            @Override
            public void onBillingServiceDisconnected() { connecting = false; }
        });
    }

    @PluginMethod
    public void init(PluginCall call) {
        whenReady(call, () -> { JSObject o = new JSObject(); o.put("ok", true); call.resolve(o); });
    }

    /** the products with their prices in the player's currency; ids Play Console does not know are left out */
    @PluginMethod
    public void getProducts(PluginCall call) {
        JSArray ids = call.getArray("ids");
        if (ids == null) { call.reject("ids missing"); return; }
        List<QueryProductDetailsParams.Product> list = new ArrayList<>();
        try {
            for (int i = 0; i < ids.length(); i++) {
                list.add(QueryProductDetailsParams.Product.newBuilder().setProductId(ids.getString(i)).setProductType(BillingClient.ProductType.INAPP).build());
            }
        } catch (Exception e) { call.reject("bad ids"); return; }
        whenReady(call, () -> client.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(list).build(), (r, res) -> {
            JSArray out = new JSArray();
            if (r.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                for (ProductDetails d : res.getProductDetailsList()) {
                    details.put(d.getProductId(), d);
                    ProductDetails.OneTimePurchaseOfferDetails offer = d.getOneTimePurchaseOfferDetails();
                    JSObject p = new JSObject();
                    p.put("id", d.getProductId());
                    p.put("title", d.getName());
                    p.put("description", d.getDescription());
                    if (offer != null) {
                        p.put("price", offer.getFormattedPrice());
                        p.put("micros", offer.getPriceAmountMicros());
                        p.put("currency", offer.getPriceCurrencyCode());
                    }
                    out.put(p);
                }
            }
            JSObject o = new JSObject(); o.put("code", r.getResponseCode()); o.put("products", out);
            call.resolve(o);
        }));
    }

    /** opens Google Play's purchase sheet; the outcome arrives as a "purchases" event */
    @PluginMethod
    public void purchase(PluginCall call) {
        String id = call.getString("id");
        ProductDetails d = id == null ? null : details.get(id);
        if (d == null) { call.reject("product not loaded", "4"); return; }
        whenReady(call, () -> getActivity().runOnUiThread(() -> {
            List<BillingFlowParams.ProductDetailsParams> pp = new ArrayList<>();
            pp.add(BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(d).build());
            BillingResult r = client.launchBillingFlow(getActivity(), BillingFlowParams.newBuilder().setProductDetailsParamsList(pp).build());
            JSObject o = new JSObject(); o.put("code", r.getResponseCode()); o.put("message", r.getDebugMessage());
            call.resolve(o);
        }));
    }

    /** every purchase Google Play still has open for this account: the one-time products it owns and any
     *  yen pack that was paid but not yet consumed */
    @PluginMethod
    public void queryOwned(PluginCall call) {
        whenReady(call, () -> client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(), (r, list) -> {
            JSObject o = new JSObject(); o.put("code", r.getResponseCode()); o.put("purchases", toJs(list));
            call.resolve(o);
        }));
    }

    @PluginMethod
    public void consume(PluginCall call) {
        String token = call.getString("token");
        if (token == null) { call.reject("token missing"); return; }
        whenReady(call, () -> client.consumeAsync(ConsumeParams.newBuilder().setPurchaseToken(token).build(), (r, t) -> {
            JSObject o = new JSObject(); o.put("code", r.getResponseCode()); call.resolve(o);
        }));
    }

    @PluginMethod
    public void acknowledge(PluginCall call) {
        String token = call.getString("token");
        if (token == null) { call.reject("token missing"); return; }
        whenReady(call, () -> client.acknowledgePurchase(AcknowledgePurchaseParams.newBuilder().setPurchaseToken(token).build(), (r) -> {
            JSObject o = new JSObject(); o.put("code", r.getResponseCode()); call.resolve(o);
        }));
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult r, List<Purchase> list) {
        JSObject o = new JSObject();
        o.put("code", r.getResponseCode());
        o.put("message", r.getDebugMessage());
        o.put("purchases", toJs(list));
        notifyListeners("purchases", o, true);
    }

    private static JSArray toJs(List<Purchase> list) {
        JSArray out = new JSArray();
        if (list == null) return out;
        for (Purchase p : list) {
            JSObject j = new JSObject();
            JSArray ids = new JSArray();
            for (String id : p.getProducts()) ids.put(id);
            j.put("products", ids);
            j.put("token", p.getPurchaseToken());
            j.put("orderId", p.getOrderId());
            j.put("state", p.getPurchaseState());
            j.put("acknowledged", p.isAcknowledged());
            j.put("quantity", p.getQuantity());
            out.put(j);
        }
        return out;
    }

    @Override
    protected void handleOnDestroy() {
        if (client != null) client.endConnection();
    }
}
