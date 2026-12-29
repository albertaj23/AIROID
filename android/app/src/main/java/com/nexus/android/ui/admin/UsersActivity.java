package com.nexus.android.ui.admin;

import com.nexus.android.ui.Clip;
import com.nexus.android.ui.Secure;
import com.google.android.material.textfield.TextInputLayout;
import android.text.InputType;
import android.content.Intent;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.widget.RadioGroup;
import android.widget.TextView;
import android.widget.Toast;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.nexus.android.R;
import com.nexus.android.ui.BaseActivity;
import com.nexus.android.ui.Times;
import com.nexus.android.ui.TwoLineAdapter;
import com.nexus.android.ui.UiText;
import com.nexus.android.ui.account.AccountActivity;
import com.nexus.core.dto.User;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

/**
 * Admin › Users: invite by email, status badges and invitation delivery, resend/revoke,
 * disable/enable, password reset, role and delete (destructive ones confirmed first).
 */
public class UsersActivity extends BaseActivity {
    private UsersViewModel vm;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_admin_list);
        setupToolbar(R.string.users_title, true);
        bindConnectionBanner();
        vm = viewModel(UsersViewModel.class);

        RecyclerView list = findViewById(R.id.list);
        list.setLayoutManager(new LinearLayoutManager(this));
        TwoLineAdapter adapter = new TwoLineAdapter(item -> actions((User) item.payload));
        list.setAdapter(adapter);
        View mailNotice = findViewById(R.id.notice);
        vm.mailOff().observe(this, off -> mailNotice.setVisibility(Boolean.TRUE.equals(off) ? View.VISIBLE : View.GONE));
        vm.shareLink().observe(this, shot -> {
            UsersViewModel.ShareLink link = shot == null ? null : shot.take();
            if (link != null) showLink(link);
        });
        TextView empty = findViewById(R.id.empty);
        empty.setText(R.string.users_empty);
        vm.users().observe(this, users -> render(adapter, empty, users));
        vm.me().observe(this, me -> render(adapter, empty, vm.users().getValue()));

        SwipeRefreshLayout swipe = findViewById(R.id.swipe_refresh);
        swipe.setOnRefreshListener(vm::load);
        vm.busy().observe(this, b -> swipe.setRefreshing(Boolean.TRUE.equals(b)));
        TextView error = findViewById(R.id.error);
        vm.error().observe(this, e -> {
            error.setVisibility(e == null ? View.GONE : View.VISIBLE);
            error.setText(e == null ? "" : e.resolve(this));
        });
        vm.message().observe(this, shot -> {
            UiText m = shot == null ? null : shot.take();
            if (m != null) Toast.makeText(this, m.resolve(this), Toast.LENGTH_LONG).show();
        });
        MaterialButton add = findViewById(R.id.action);
        add.setText(R.string.users_invite);
        add.setOnClickListener(v -> invite());
        vm.load();
    }

    private void render(TwoLineAdapter adapter, TextView empty, List<User> users) {
        if (users == null) return;
        List<TwoLineAdapter.Item> items = new ArrayList<>();
        for (User u : users) {
            String role = AccountActivity.roleLabel(this, u.role);
            String subtitle = vm.isMe(u) ? getString(R.string.users_item_you, role) : role;
            if (u.email != null) subtitle += " · " + u.email;
            String delivery = deliveryLabel(u);
            if (delivery != null) subtitle += "\n" + delivery;
            items.add(new TwoLineAdapter.Item(u.id + "|" + vm.isMe(u), u.username, subtitle, u, statusLabel(u.status)));
        }
        adapter.submitList(items);
        empty.setVisibility(items.isEmpty() ? View.VISIBLE : View.GONE);
    }

    private String statusLabel(String status) {
        if (status == null) return null; // an older hub
        switch (status) {
            case "invited":
                return getString(R.string.users_status_invited);
            case "disabled":
                return getString(R.string.users_status_disabled);
            case "active":
                return getString(R.string.users_status_active);
            default:
                return status;
        }
    }

    private String deliveryLabel(User u) {
        if (u.invitation == null || u.invitation.delivery == null) return null;
        int text;
        switch (u.invitation.delivery) {
            case "queued":
                text = R.string.users_delivery_queued;
                break;
            case "sent":
                text = R.string.users_delivery_sent;
                break;
            case "failed":
                text = R.string.users_delivery_failed;
                break;
            case "manual":
                text = R.string.users_delivery_manual;
                break;
            default:
                return null;
        }
        return getString(text, Times.dateTime(u.invitation.expiresAt, ZoneId.systemDefault()));
    }

    private void actions(User u) {
        List<String> labels = new ArrayList<>();
        List<Runnable> runs = new ArrayList<>();
        boolean admin = "admin".equals(u.role);
        if (u.email == null) add(labels, runs, R.string.users_add_email, () -> addEmail(u));
        add(labels, runs, admin ? R.string.users_make_member : R.string.users_make_admin,
                () -> confirmRole(u, admin ? "member" : "admin"));
        if ("invited".equals(u.status)) {
            add(labels, runs, R.string.users_resend, () -> vm.resend(u));
            add(labels, runs, R.string.users_revoke, () -> confirm(R.string.users_revoke,
                    getString(R.string.users_revoke_confirm, u.username), () -> vm.revokeInvitation(u)));
        } else {
            if ("disabled".equals(u.status)) {
                add(labels, runs, R.string.users_enable, () -> vm.enable(u));
            } else {
                if (u.email != null) {
                    add(labels, runs, R.string.users_send_reset, () -> confirm(R.string.users_send_reset,
                            getString(R.string.users_send_reset_confirm, u.username, u.email), () -> vm.sendPasswordReset(u)));
                } else {
                    add(labels, runs, R.string.users_reset_password, () -> resetPassword(u));
                }
                if (!vm.isMe(u)) {
                    add(labels, runs, R.string.users_disable, () -> confirm(R.string.users_disable,
                            getString(R.string.users_disable_confirm, u.username), () -> vm.disable(u)));
                }
            }
            add(labels, runs, R.string.users_delete, () -> confirm(R.string.users_delete,
                    getString(R.string.users_delete_confirm, u.username), () -> vm.delete(u)));
        }
        new MaterialAlertDialogBuilder(this)
                .setTitle(u.username)
                .setItems(labels.toArray(new String[0]), (d, which) -> runs.get(which).run())
                .setNegativeButton(R.string.cancel, null)
                .show();
    }

    private void add(List<String> labels, List<Runnable> runs, int label, Runnable run) {
        labels.add(getString(label));
        runs.add(run);
    }

    private void confirm(int title, String message, Runnable yes) {
        new MaterialAlertDialogBuilder(this)
                .setTitle(title)
                .setMessage(message)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(title, (d, w) -> yes.run())
                .show();
    }

    /** The hub sends no mail: the link is shown this once, to copy or share. */
    private void showLink(UsersViewModel.ShareLink link) {
        View form = LayoutInflater.from(this).inflate(R.layout.dialog_share_link, null);
        ((TextView) form.findViewById(R.id.link_intro)).setText(getString(R.string.share_link_intro, link.username,
                Times.dateTime(link.expiresAt, ZoneId.systemDefault())));
        ((TextView) form.findViewById(R.id.link)).setText(link.link);
        form.findViewById(R.id.link_copy).setOnClickListener(v -> copy(link.link));
        form.findViewById(R.id.link_share).setOnClickListener(v -> startActivity(Intent.createChooser(
                new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link.link), null)));
        Secure.show(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.share_link_title)
                .setView(form)
                .setCancelable(false)
                .setPositiveButton(R.string.done, null));
    }

    private void copy(String link) {
        Clip.copySensitive(this, getString(R.string.share_link_title), link);
        Toast.makeText(this, R.string.share_link_copied, Toast.LENGTH_SHORT).show();
    }

    private void confirmRole(User u, String role) {
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.users_role)
                .setMessage(getString(R.string.users_role_confirm, u.username, AccountActivity.roleLabel(this, role)))
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(admin(role) ? R.string.users_make_admin : R.string.users_make_member, (d, w) -> vm.setRole(u, role))
                .show();
    }

    private static boolean admin(String role) {
        return "admin".equals(role);
    }

    private void resetPassword(User u) {
        View form = LayoutInflater.from(this).inflate(R.layout.dialog_password, null);
        form.findViewById(R.id.current_layout).setVisibility(View.GONE);
        TextView message = form.findViewById(R.id.message);
        message.setText(getString(R.string.users_reset_confirm, u.username));
        message.setVisibility(View.VISIBLE);
        TextView next = form.findViewById(R.id.new_password);
        TextView confirm = form.findViewById(R.id.confirm);
        Secure.show(new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.users_reset_password)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.users_reset_password, (d, w) -> vm.resetPassword(u, text(next), text(confirm))));
    }

    private void addEmail(User u) {
        View form = LayoutInflater.from(this).inflate(R.layout.dialog_text_input, null);
        TextView input = form.findViewById(R.id.text_input);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        ((TextInputLayout) form.findViewById(R.id.text_input_layout)).setHint(getString(R.string.users_email));
        new MaterialAlertDialogBuilder(this)
                .setTitle(getString(R.string.users_add_email_title, u.username))
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.save, (d, w) -> vm.addEmail(u, text(input)))
                .show();
    }

    private void invite() {
        View form = LayoutInflater.from(this).inflate(R.layout.dialog_create_user, null);
        TextView username = form.findViewById(R.id.username);
        TextView email = form.findViewById(R.id.email);
        RadioGroup role = form.findViewById(R.id.role);
        new MaterialAlertDialogBuilder(this)
                .setTitle(R.string.users_invite)
                .setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.users_invite_send, (d, w) -> vm.invite(text(username), text(email),
                        role.getCheckedRadioButtonId() == R.id.role_admin ? "admin" : "member"))
                .show();
    }
}
